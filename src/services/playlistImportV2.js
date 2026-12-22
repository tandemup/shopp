// Importación conservadora de respaldos v2. Nunca elimina datos de Convex.
import { parseYouTubeUrl } from '@/src/services/urlSafety';
import { getLocalLyrics, saveLocalLyrics } from '@/src/storage/lyricsStorage';
import { isPlaylistArtwork } from '@/src/services/playlistArtwork';
const MAX_LRC_BYTES = 512 * 1024;
const utf8Size = (str) => new TextEncoder().encode(str).length;

export function validatePlaylistImport(payload, itemType, options) {
  const listType = `${itemType}s`;
  const expectedType = payload?.type === itemType ? itemType : listType;
  if (payload?.version !== 1) return validatePlaylistBackupV2(payload, expectedType, options);
  if (payload.type !== expectedType) throw new Error('El tipo del respaldo no corresponde a esta utilidad.');

  // El JSON v1 guardaba referencias a las letras, pero no el contenido LRC.
  const fromLegacy = playlist => {
    if (playlist?.type !== itemType || !Array.isArray(playlist.tracks)) return null;
    return {
      ...playlist,
      tracks: playlist.tracks.map(track => track && typeof track === 'object' ? {
        kind: track.kind,
        concertId: track.concertId, concertTitle: track.concertTitle,
        title: track.title,
        url: track.url,
        videoId: track.videoId,
        playlistId: track.playlistId,
        artworkUrl: track.artworkUrl,
        lyricsDisabled: true,
      } : track),
    };
  };
  const legacy = expectedType === itemType
    ? fromLegacy(payload)
    : { playlists: Array.isArray(payload.playlists) ? payload.playlists.map(fromLegacy) : null };
  const normalized = { ...legacy, type: expectedType, app: 'Shopp', version: 2, backupStatus: 'complete', lyricsEntries: 0 };
  return validatePlaylistBackupV2(normalized, expectedType, options);
}

export function validatePlaylistBackupV2(payload, expectedType, { minimumTracks = 1, maximumTracks = 1000, preserveArtwork = false } = {}) {
  if (!payload || payload.app !== 'Shopp' || payload.version !== 2 || payload.backupStatus !== 'complete')
    throw new Error('El archivo no es un respaldo Shopp v2 completo.');
  if (payload.type !== expectedType) throw new Error('El tipo del respaldo no corresponde a esta utilidad.');
  const isList = expectedType.endsWith('playlists');
  const entries = isList ? payload.playlists : [payload];
  if (!Array.isArray(entries) || (!isList && !entries[0])) throw new Error('No hay playlists válidas en el respaldo.');
  const parsed = entries.map((playlist, p) => {
    if (Array.isArray(playlist?.tracks) && playlist.tracks.length > maximumTracks)
      throw new Error(`Playlist ${p + 1}: se admiten hasta ${maximumTracks} pistas.`);
    if (!playlist || typeof playlist.title !== 'string' || !playlist.title.trim() || !Array.isArray(playlist.tracks) ||
        playlist.tracks.length < minimumTracks || playlist.tracks.length > maximumTracks)
      throw new Error(`Playlist ${p + 1}: título o número de elementos no válido.`);
    const isClassical = expectedType.includes('classical');
    const seenConcerts = new Set();
    let previousConcert = null;
    let previousTitle = null;
    let movementCount = 0;
    const tracks = playlist.tracks.map((track, i) => {
      if (!track || typeof track !== 'object') throw new Error(`Elemento ${i+1} no válido.`);
      const kind = track.kind === 'album' ? 'album' : 'single';
      const id = isClassical ? track.concertId : null;
      const title = track.concertTitle;
      if (id != null) {
        if (kind !== 'single' || typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id) ||
            typeof title !== 'string' || !title.trim() || title.length > 120 ||
            (previousConcert !== id && seenConcerts.has(id)) ||
            (previousConcert === id && previousTitle !== title))
          throw new Error(`Concierto inválido en «${playlist.title}», elemento ${i+1}.`);
        movementCount = previousConcert === id ? movementCount + 1 : 1;
        if (movementCount > 100) throw new Error('Un concierto admite hasta 100 movimientos.');
        seenConcerts.add(id);
      }
      previousConcert = id || null;
      previousTitle = title;

      const parsedUrl = parseYouTubeUrl(String(track.url || (kind === 'album' ? `https://www.youtube.com/playlist?list=${track.playlistId || ''}` : `https://www.youtube.com/watch?v=${track.videoId || ''}`)));
      if (!parsedUrl.isValid || (kind === 'album' ? !parsedUrl.playlistId : !parsedUrl.videoId))
        throw new Error(`URL no válida en «${playlist.title}», elemento ${i+1}.`);
      const translated = track.translationLrc;
      if (translated != null && (typeof translated.text !== 'string' || utf8Size(translated.text) > MAX_LRC_BYTES ||
          typeof translated.fileName !== 'string' || !translated.fileName.toLowerCase().endsWith('.lrc')))
        throw new Error('Traducción LRC inválida en el elemento ' + (i + 1));
      const backup = track.lyricsBackup;
      if (backup != null && (typeof backup.text !== 'string' || utf8Size(backup.text) > MAX_LRC_BYTES ||
          typeof backup.fileName !== 'string' || !backup.fileName.toLowerCase().endsWith('.lrc')))
        throw new Error(`LRC inválido en «${playlist.title}», elemento ${i+1}.`);
      if (!backup && (track.lyricsStorageId || track.lyricsFileName || track.lyricsSize))
        throw new Error(`Faltan letras LRC en «${playlist.title}», elemento ${i+1}.`);
      return {
        kind,
        ...(id ? { concertId: id, concertTitle: title.trim() } : {}),
        videoId: parsedUrl.videoId || undefined,
        playlistId: parsedUrl.playlistId || undefined,
        title: String(track.title || '').trim() || `Elemento ${i+1}`,
        ...(preserveArtwork && [track.artworkUrl, track.coverImage, track.imageUrl].some(isPlaylistArtwork)
          ? { artworkUrl: [track.artworkUrl, track.coverImage, track.imageUrl].find(isPlaylistArtwork) } : {}),
        ...(translated ? { translationLrc: { fileName: translated.fileName, text: translated.text } } : {}),
        lyricsBackup: backup || null,
        lyricsDisabled: !backup && track.lyricsDisabled === true,
      };
    });
    // Aceptar respaldos anteriores sin obras; rechazar catálogos malformados.
    const works = playlist.works == null ? [] : playlist.works;
    if (!Array.isArray(works) || works.length > 1000 || works.some(work =>
      !work || typeof work.id !== "string" || work.id.length > 100 ||
      typeof work.title !== "string" || work.title.length > 300 ||
        !Array.isArray(work.trackKeys) || work.trackKeys.length < 1 ||
      work.trackKeys.length > 1000 || work.trackKeys.some(key =>
        typeof key !== "string" || key.length > 160))) {
      throw new Error(`Catálogo de obras inválido en «${playlist.title}».`);
    }
    return {
      ...(preserveArtwork ? {
      ...(['first','none','mosaic','custom'].includes(playlist.coverMode) ? {coverMode:playlist.coverMode} : {}),
        artworkUrl: [playlist.artworkUrl, playlist.coverImage, playlist.imageUrl].find(isPlaylistArtwork) || '',
      } : {}),
      ...(expectedType.includes('classical') ? { works: works.map(work => ({
        id: work.id, title: work.title,
        subtitle: String(work.subtitle || "").slice(0, 300),
        image: ["auto", "artwork", "youtube", "general"].includes(work.image) ? work.image : "auto",
        composer: String(work.composer || "").slice(0, 300),
        conductor: String(work.conductor || "").slice(0, 300),
        orchestra: String(work.orchestra || "").slice(0, 300),
        soloist: String(work.soloist || "").slice(0, 300),
        trackKeys: [...work.trackKeys],
      })) } : {}),
      title: playlist.title.trim(), tracks, shareable: playlist.shareable === true,
      collectionType: expectedType.includes('classical') ? 'classical' : 'playlist',
      ...Object.fromEntries(['composer','performer','conductor','orchestra','period','year'].map(k => [k, String(playlist[k] || '')])),
    };
  });
  const actualLyrics = parsed.reduce((n,p) => n+p.tracks.filter(t=>t.lyricsBackup).length,0);
  if (payload.lyricsEntries !== actualLyrics)
    throw new Error(`El respaldo declara ${payload.lyricsEntries} letras pero contiene ${actualLyrics}.`);
  return parsed;
}

export async function importPlaylistBackupV2({ playlists, existing = [], clientId, createPlaylist, generateUploadUrl, setPlaylistShareable }) {
  const signatures = new Set(existing.map(p => `${p.title.toLowerCase()}|${p.tracks.map(t=>t.videoId || t.playlistId).join(',')}`));
  let added = 0, skipped = 0, lyricsRestored = 0;
  // No se reutilizan los IDs de archivo Convex del origen: se sube una copia nueva.
  for (const playlist of playlists) {
    const signature = `${playlist.title.toLowerCase()}|${playlist.tracks.map(t=>t.videoId || t.playlistId).join(',')}`;
    if (signatures.has(signature)) {
      // Una playlist duplicada puede existir en Convex aunque este navegador
      // todavía no tenga las letras en IndexedDB (Safari y Chrome aíslan sus
      // datos locales). Restaurar las LRC que faltan sin crear otra playlist.
      for (const track of playlist.tracks) {
        if (!track.lyricsBackup) continue;
        const current = await getLocalLyrics(track);
        if (String(current?.text || '').trim()) continue;
        await saveLocalLyrics(track, track.lyricsBackup.text, {
          fileName: track.lyricsBackup.fileName,
        });
        lyricsRestored++;
      }
      skipped++;
      continue;
    }
    const tracks = [];
    for (const track of playlist.tracks) {
      const { lyricsBackup, ...clean } = track;
      if (lyricsBackup) {
        const uploadUrl = await generateUploadUrl();
        const bytes = new TextEncoder().encode(lyricsBackup.text);
        const response = await fetch(uploadUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: new Blob([bytes], { type: 'text/plain' }) });
        if (!response.ok) throw new Error(`No se pudo subir LRC (${response.status}).`);
        const uploaded = await response.json();
        if (!uploaded.storageId) throw new Error('Convex no devolvió el ID del archivo LRC.');
        clean.lyricsStorageId = uploaded.storageId;
        clean.lyricsFileName = lyricsBackup.fileName;
        clean.lyricsMimeType = 'text/plain';
        clean.lyricsSize = bytes.byteLength;
      }
      tracks.push(clean);
    }
    const createdId = await createPlaylist({ clientId, title: playlist.title, collectionType: playlist.collectionType,
      ...(playlist.collectionType === 'classical' ? Object.fromEntries(['composer','performer','conductor','orchestra','period','year'].map(k => [k, playlist[k]])) : {}),
      tracks });
    if (playlist.shareable && createdId && setPlaylistShareable) {
      await setPlaylistShareable({ playlistId: createdId, clientId, shareable: true });
    }
    // La copia local es adicional; Convex mantiene su propio LRC restaurado.
    for (const track of playlist.tracks) {
      if (track.lyricsBackup) {
        const current = await getLocalLyrics(track);
        if (!String(current?.text || '').trim()) {
          await saveLocalLyrics(track, track.lyricsBackup.text, {
            fileName: track.lyricsBackup.fileName,
          });
          lyricsRestored++;
        }
      }
    }
    signatures.add(signature); added++;
  }
  return { added, skipped, lyricsRestored };
}
