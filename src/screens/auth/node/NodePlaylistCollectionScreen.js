import PlaylistCover, { coverMode, picture, modes } from '@/src/components/chat/PlaylistCover';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { playlistArtworkFromImage } from '@/src/services/playlistArtwork';
import TrackBrowser, { useTrackBrowser } from '@/src/components/playback/TrackBrowser';
import { useNodeAuth } from '@/src/context/NodeAuthContext';
import { privateArtwork, artworkApiReady, localArtworkApi } from '@/src/services/privateArtwork';
import { verifyArtworkBackup } from '@/src/services/verifyArtworkBackup';
import { COLORS } from "@/src/constants/colors";
import { concertGroups, groupExistingMovements, ungroupConcert } from "@/src/services/classicalConcerts";
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ClassicalTrackOrder, { moveClassicalTrack, ClassicalTrackOrderButton } from "@/src/screens/playlist/ClassicalTrackOrder";
import { ActivityIndicator, AppState, BackHandler, FlatList, Image, Modal, Platform, Pressable, SafeAreaView, ScrollView, Share, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { safeAlert, safeConfirm } from '@/src/components/ui/alert/safeAlert';
import DialogHost from '@/src/components/ui/alert/DialogHost';
import CustomYouTubePlaylistPlayer from '@/src/components/chat/CustomYouTubePlaylistPlayer';
import { MusicCardPrintEditor } from '@/src/screens/playlist/PrintMusicCardScreen';
import { parseYouTubeUrl } from '@/src/services/urlSafety';
import { isPlaylistArtwork } from '@/src/services/playlistArtwork';
import { getPlaylistArtworkSize, preparePickedPlaylistArtwork, preparePlaylistArtwork } from '@/src/services/preparePlaylistArtwork';
import { readPlaylistImportAsset } from '@/src/services/playlistArchiveImport';
import { validatePlaylistImport } from '@/src/services/playlistImportV2';
import { importPlaylistsLocally } from '@/src/services/playlistLocalImport';
import { makePlaylistBackupV2 } from '@/src/services/playlistBackupV2';
import * as localRepo from '@/src/storage/playlists/playlistRepository';
import { getLocalLyrics, newLyricsStorageKey } from '@/src/storage/lyricsStorage';

function normalizePlaylistFilename(name) {
  const basename = String(name ?? '')
    .trim()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/(?:\.json)+$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 120)
    .replace(/^-+|-+$/g, '');
  if (!basename) return '';
  const safeBase = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(basename) ? `shopp-${basename}` : basename;
  return `${safeBase}.json`;
}

async function savePlaylistJson(name, data) {
  const filename = normalizePlaylistFilename(name) || 'shopp-playlist.json';
  const json = JSON.stringify(data, null, 2);
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return true;
  }
  const FileSystem = await import('expo-file-system/legacy');
  if (Platform.OS === 'android') {
    const folder = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!folder.granted) return false;
    const uri = await FileSystem.StorageAccessFramework.createFileAsync(folder.directoryUri, filename, 'application/json');
    await FileSystem.writeAsStringAsync(uri, json);
    return true;
  }
  const uri = FileSystem.cacheDirectory + filename;
  await FileSystem.writeAsStringAsync(uri, json);
  const result = await Share.share({ title: filename, url: uri });
  return result.action !== Share.dismissedAction;
}

async function prepareExportPlaylist({ tracks, ...playlist }, mode, cloud) {
  async function portable({ artworkUrl, coverImage, imageUrl, localOwnerId, ...data }) {
    if (mode === 'none') return data;
    const source = [artworkUrl, coverImage, imageUrl].find(isPlaylistArtwork);
    if (!source) {
      if (artworkUrl || coverImage || imageUrl) throw new Error('Carátula no válida en «' + data.title + '». Sustitúyela o exporta sin carátulas.');
      return data;
    }
    if (mode === 'url' && await cloud.link(source)) return {...data,artworkUrl:source};
    const image = /^https:/i.test(source)
      ? await preparePlaylistArtwork(source, { picked: true }) : source;
    if (!/^data:image/i.test(image) || !isPlaylistArtwork(image)) throw new Error('No se pudo incluir la carátula de «' + data.title + '».');
    return { ...data, artworkUrl: image };
  }
  const entry = await portable(playlist);
  entry.coverMode = mode === 'none' ? 'none' : coverMode(playlist);
  entry.tracks = [];
  for (const track of tracks) entry.tracks.push(await portable(track));
  return entry;
}

const trackKey = track => String(track.kind === 'album' ? track.playlistId || '' : track.videoId || '').trim();
const emptyWork = { title: '', trackKeys: [] };

const collectionOrderKey = collection => `shopp:node:${collection}-collection-order:v1`;
const collectionId = item => String(item.id || item._id);

function collectionScrollStep(pointer, bounds) {
  if (pointer.x < bounds.left || pointer.x > bounds.right ||
      pointer.y < bounds.top || pointer.y > bounds.bottom) return 0;

  const edge = Math.min(80, (bounds.bottom - bounds.top) / 3);
  if (!edge) return 0;
  const fromTop = pointer.y - bounds.top;
  const fromBottom = bounds.bottom - pointer.y;
  if (fromTop < edge) return -Math.ceil(18 * (1 - fromTop / edge));
  if (fromBottom < edge) return Math.ceil(18 * (1 - fromBottom / edge));
  return 0;
}

function readCollectionOrder(orderKey) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(orderKey));
    return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function applyCollectionOrder(items, order) {
  const ranks = new Map(order.map((id, index) => [id, index]));
  return [...items].sort((a, b) =>
    (ranks.get(collectionId(a)) ?? order.length) - (ranks.get(collectionId(b)) ?? order.length));
}

function reorderCollections(ids, source, target, after) {
  if (source === target || !ids.includes(source) || !ids.includes(target)) return ids;
  const next = ids.filter(id => id !== source);
  next.splice(next.indexOf(target) + Number(after), 0, source);
  return next;
}

const MAX_LRC_BYTES = 512 * 1024;
const CLASSICAL_FIELDS = [
  ['composer', 'Compositor'],
  ['performer', 'Intérprete'],
  ['conductor', 'Director'],
  ['orchestra', 'Orquesta'],
  ['period', 'Periodo'],
  ['year', 'Año'],
];
const identity = track => track?.kind === 'album' ? `album:${track.playlistId}` : `single:${track?.videoId}`;
const urlFor = track => track?.kind === 'album'
  ? `https://www.youtube.com/playlist?list=${track.playlistId}`
  : `https://www.youtube.com/watch?v=${track?.videoId || ''}${track?.playlistId ? `&list=${track.playlistId}` : ''}`;
const explain = error => error?.message || 'No se pudo completar la operación.';

const normalizeSearch = value => String(value ?? '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function playlistSearchText(playlist) {
  const fields = [playlist.title, playlist.author, playlist.artist];
  if (playlist.collectionType === 'classical') {
    fields.push(...CLASSICAL_FIELDS.map(([key]) => playlist[key]));
    for (const work of playlist.works || []) {
      fields.push(work.title, work.subtitle, work.composer, work.conductor, work.orchestra, work.soloist);
    }
  }
  for (const track of playlist.tracks || []) {
    fields.push(track.title, track.author, track.artist, track.concertTitle);
  }
  return normalizeSearch(fields.join(' '));
}

function CoverPreview({ uri }) {
  const [size, setSize] = useState(null);
  useEffect(() => {
    let current = true;
    getPlaylistArtworkSize(uri).then(
      dimensions => {
        if (current) setSize({ uri, ...dimensions });
      },
      () => {
        if (current) setSize(null);
      },
    );
    return () => { current = false; };
  }, [uri]);

  return (
    <View style={styles.coverPreviewRow}>
      <Image source={{ uri }} style={styles.coverPreview} resizeMode="contain" />
      {size?.uri === uri && size.width > 0 && size.height > 0 ? (
        <Text style={styles.coverDimensions}>{size.width} × {size.height} px</Text>
      ) : null}
    </View>
  );
}

function lyricsFileSize(fileName, text) {
  if (!/\.lrc$/i.test(fileName)) throw new Error('Selecciona un archivo con extensión .lrc.');
  if (!text.trim()) throw new Error('Escribe la letra o pulsa «Quitar letra» si quieres dejarla vacía.');
  const size = new TextEncoder().encode(text).length;
  if (size > MAX_LRC_BYTES) throw new Error('El archivo LRC no puede superar 512 KB.');
  return size;
}

function LrcPanel({ label, file, editing, text, disabled, pick, edit, remove, change }) {
  const language = text?.match(/^\[la:([^\]]+)\]/im)?.[1];
  return <View style={styles.mediaSection}>
    <Text style={styles.fieldLabel}>{label} (.lrc)</Text>
    <Text numberOfLines={1} style={styles.mediaFileName}>{file || 'Sin archivo'}</Text>
    <View style={styles.mediaActions}>
      {[[file ? 'Cambiar' : 'Importar', pick], [editing ? 'Cerrar editor' : 'Editar', edit],
        ...(file ? [['Eliminar', remove]] : [])].map(([title, action]) =>
        <Pressable key={title} accessibilityRole="button" disabled={disabled} onPress={action} style={styles.secondary}>
          <Text style={title === 'Eliminar' ? styles.removeMediaText : styles.secondaryText}>{title}</Text>
        </Pressable>)}
    </View>
    {editing && <>
      <Text style={styles.hint}>Idioma: {language || 'sin indicar'} · Puedes añadir [la:es] o [la:en] al inicio.</Text>
      <TextInput multiline editable={!disabled} autoCorrect={false} autoCapitalize="none"
        accessibilityLabel={label} placeholderTextColor={COLORS.textSoft}
        placeholder="[00:12.00] Escribe aquí el primer verso" value={text || ''}
        style={[styles.input, styles.lyricsTextInput]} onChangeText={change} />
    </>}
  </View>;
}

function ArtworkGallery({ cloud, choose, disabled }) {
  const [page,setPage] = useState(null);
  const [data,setData] = useState(null);
  useEffect(() => {
    if (page === null) return;
    let active = true;
    setData(null);
    cloud.gallery(page).then(value => { if (active) setData(value); })
      .catch(error => { if (active) setData({error:explain(error)}); });
    return () => { active=false; };
  },[page,cloud]);
  const button = (label,action) => (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={action} style={styles.secondary}>
      <Text style={styles.secondaryText}>{label}</Text>
    </Pressable>
  );
  return <View style={{gap:8}}>
    {button(page === null ? 'Mis carátulas' : 'Cerrar galería',() => setPage(page === null ? 0 : null))}
    {page !== null && (!data ? <ActivityIndicator /> : data.error
      ? <Text accessibilityRole="alert" style={styles.error}>{data.error}</Text>
      : <>
        {!data.items.length && <Text style={styles.hint}>No hay carátulas en esta página.</Text>}
        <View style={styles.mediaActions}>
          {data.items.map((row,index) => <Pressable key={row.id} disabled={disabled} accessibilityRole="button"
            accessibilityLabel={`Usar carátula ${page*6+index+1}, ${row.width} por ${row.height}`}
            onPress={() => { choose(row.image); setPage(null); }}
            style={{padding:4,borderColor:'#bfdbfe',borderWidth:1}}>
            <Image source={{uri:row.image}} style={{width:84,height:84}} resizeMode="contain" />
            <Text style={[styles.hint,{textAlign:'center'}]}>{row.width} × {row.height}</Text>
          </Pressable>)}
        </View>
        <View style={styles.mediaActions}>
          {page > 0 && button('Anterior',() => setPage(page-1))}
          {data.more && button('Siguiente',() => setPage(page+1))}
        </View>
      </>)}
  </View>;
}

let draftSequence = 0;
function makeDraft(track = null, kind = track?.kind || 'single') {
  return {
    key: ++draftSequence,
    kind,
    concertId: track?.concertId, concertTitle: track?.concertTitle,
    title: track?.title || '',
    url: track ? urlFor(track) : '',
    artworkUrl: track?.artworkUrl || '',
    original: track,
    lyrics: undefined,
  };
}

function draftMedia(url, kind) {
  const parsed = parseYouTubeUrl(url.trim());
  if (!parsed.isValid || (kind === 'album' ? !parsed.playlistId : !parsed.videoId)) return null;
  return {
    kind,
    videoId: kind === 'single' ? parsed.videoId : undefined,
    playlistId: parsed.playlistId || undefined,
  };
}

function originalTrackFor(draft, media = draftMedia(draft.url, draft.kind)) {
  return media && draft.original && identity(draft.original) === identity(media)
    ? draft.original : null;
}

function parseDraft(title, drafts, collection, classicalDetails) {
  const cleanTitle = title.trim();
  if (!cleanTitle) throw new Error('Escribe el título de la playlist.');
  const elements = drafts.filter(draft => draft.concertId || draft.url.trim() || draft.title.trim() || draft.artworkUrl.trim() || draft.lyrics || draft.translation);
  const logical = concertGroups(elements);
  const limit = 1000;
  if (logical.length < 1 || logical.length > limit || elements.length > 1000) throw new Error(`Añade entre 1 y ${limit} ${collection === 'classical' ? 'obras, playlists o conciertos' : 'elementos'} (máximo 1000 vídeos).`);
  for (const group of logical) {
    if (group.id && (!group.title?.trim() || group.tracks.length > 100)) throw new Error('Escribe el título del concierto y añade hasta 100 movimientos.');
  }
  const lyricsChanges = [];
  const tracks = elements.map((draft, index) => {
    const media = draftMedia(draft.url, draft.kind);
    if (!media) {
      if (collection !== 'classical') throw new Error(`Introduce un enlace válido para el elemento ${index + 1}.`);
      const groups = concertGroups(drafts);
      const position = groups.findIndex(g => g.tracks.some(t => t.key === draft.key));
      const group = groups[position];
      const label = group.id
        ? `el movimiento ${group.tracks.findIndex(t => t.key === draft.key) + 1} del concierto ${position + 1}`
        : `${draft.kind === 'album' ? 'la playlist' : 'la obra'} ${position + 1}`;
      throw new Error(`Introduce un enlace válido para ${label}.`);
    }
    const originalTrack = originalTrackFor(draft, media);
    const artworkUrl = draft.artworkUrl.trim();
    if (artworkUrl && !isPlaylistArtwork(artworkUrl)) {
      throw new Error(`Sustituye o quita la carátula no válida de ${collection === 'classical' ? 'la pista' : 'el elemento'} ${index + 1}.`);
    }
    const track = {
      ...(originalTrack || { lyricsDisabled: true }),
      ...media,
      title: draft.title.trim() || `${collection !== 'classical' ? 'Elemento' : draft.concertId ? 'Movimiento' : draft.kind === 'album' ? 'Playlist' : 'Obra'} ${index + 1}`,
      artworkUrl,
    };
    delete track.concertId;
    delete track.concertTitle;
    if (collection === 'classical' && draft.concertId) {
      track.concertId = draft.concertId;
      track.concertTitle = draft.concertTitle.trim();
    }
    if (draft.translation !== undefined) {
      delete track.translationLrc;
      if (draft.translation) {
        const { fileName, text } = draft.translation;
        lyricsFileSize(fileName, text);
        if (!/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\][^\r\n]*\S/.test(text))
          throw new Error('La traducción necesita marcas de tiempo LRC, por ejemplo [00:12.50]Texto.');
        track.translationLrc = { fileName, text };
      }
    }
    if (draft.lyrics !== undefined) {
      for (const field of ['lyricsKey', 'lyricsFileName', 'lyricsMimeType', 'lyricsSize', 'lyricsStorageId', 'lyricsUri', 'lyricsUrl']) {
        delete track[field];
      }
      track.lyricsDisabled = !draft.lyrics;
      if (draft.lyrics) {
        // Replacing a letter creates a private key for this occurrence.
        const key = newLyricsStorageKey();
        const { fileName, text } = draft.lyrics;
        const lyricsSize = lyricsFileSize(fileName, text);
        lyricsChanges.push({
          key,
          record: { fileName, text, mimeType: 'text/plain', updatedAt: Date.now(),
            videoId: track.videoId || null, playlistId: track.playlistId || null },
        });
        Object.assign(track, {
          lyricsKey: key, lyricsFileName: fileName, lyricsMimeType: 'text/plain',
          lyricsSize,
        });
      }
    }
    return track;
  });
  const playlist = { title: cleanTitle, collectionType: collection, tracks };
  if (collection === 'classical') {
    for (const [key] of CLASSICAL_FIELDS) playlist[key] = classicalDetails[key]?.trim() || '';
  }
  return { playlist, lyricsChanges };
}

const attachments = ['Carátula', 'Letra', 'Traducción'];

function trackFiles(track) {
  const original = originalTrackFor(track);
  return [
    isPlaylistArtwork(track.artworkUrl.trim()),
    Boolean(track.lyrics === undefined ? !original?.lyricsDisabled && original?.lyricsFileName : track.lyrics?.text?.trim()),
    Boolean((track.translation === undefined ? original?.translationLrc : track.translation)?.text?.trim()),
  ];
}

export default function NodePlaylistCollectionScreen({ onBack, collection, playlistOwnerId }) {
  const { user, runWithSession, accessToken } = useNodeAuth();
  const artworkOwner = user?.id && user.id === playlistOwnerId ? user.id : null;
  const cloud = useMemo(() => privateArtwork(artworkOwner,runWithSession),[artworkOwner,runWithSession]);
  const [syncRevision,setSyncRevision] = useState(0);
  const [links,setLinks] = useState(new Map());
  const syncCovers = useCallback(async () => {
    if (!artworkOwner || !artworkApiReady) return;
    try {
      const count = await cloud.resume();
      if (count) setMessage('Carátulas sincronizadas con tu cuenta.');
    } catch {
      setError('Quedan carátulas pendientes. Se reintentará al recuperar la conexión o al abrir Música.');
    } finally { setSyncRevision(n => n+1); }
  },[cloud,artworkOwner]);
  useEffect(() => {
    syncCovers();
    const sub = AppState.addEventListener('change',state => { if (state === 'active') syncCovers(); });
    globalThis.window?.addEventListener?.('online',syncCovers);
    return () => { sub.remove(); globalThis.window?.removeEventListener?.('online',syncCovers); };
  },[syncCovers]);

  const isClassical = collection === 'classical';
  const screenTitle = isClassical ? 'Música clásica' : 'Play List';
  const { width } = useWindowDimensions();
  const compactLayout = width < 600;

  const backupType = isClassical ? 'shopp-youtube-classical-playlist' : 'shopp-youtube-playlist';
  const searchLabel = isClassical ? 'Buscar música clásica' : 'Buscar playlists';
  const [local, setLocal] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pendingImport, setPendingImport] = useState(null);
  const [importConfirmation, setImportConfirmation] = useState(null);
  const [exportRequest, setExportRequest] = useState(null);
  const [exportName, setExportName] = useState('');
  const [exportNameFocused, setExportNameFocused] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [editorVisible, setEditorVisible] = useState(false);
  const [orderingTracks, setOrderingTracks] = useState(null);
  const cancelOrder = () => setOrderingTracks(null);
  const beginOrder = group => setOrderingTracks({
    rows: group ? group.tracks : draftGroups,
    start: group?.start ?? null,
  });
  const applyOrder = () => {
    const { rows, start } = orderingTracks;
    setTracksDraft(current => start === null ? rows.flatMap(group => group.tracks)
      : [...current.slice(0, start), ...rows, ...current.slice(start + rows.length)]);
    cancelOrder();
  };
  useEffect(() => {
    if (!editorVisible) setOrderingTracks(null);
  }, [editorVisible]);
  const [editingId, setEditingId] = useState(null);
  const [title, setTitle] = useState('');
  const [modeDraft, setModeDraft] = useState('first');
  const [coverDraft, setCoverDraft] = useState('');
  const [tracksDraft, setTracksDraft] = useState(() => [makeDraft()]);
  const draftGroups = useMemo(() => concertGroups(tracksDraft), [tracksDraft]);
  const editorList = React.useRef(null);
  const draftHeaders = useMemo(() => {
    const works = local.find(row => String(row.id || row._id) === editingId)?.works || [];
    const ranges = new Map(), result = {};
    for (const work of works) if (/^CD\s*\d+$/i.test(work.title || '')) {
      for (const key of work.trackKeys || []) ranges.set(key,work);
    }
    let previous;
    tracksDraft.forEach((t,index) => {
      const current = ranges.get(trackKey(t.original || {}));
      if (current !== previous) result[index] = current || null;
      previous = current;
    });
    return result;
  },[tracksDraft,local,editingId]);
  const browser = useTrackBrowser(draftGroups,draftHeaders,editorVisible);
  const addedRow = React.useRef(false);
  const addAndReveal = action => {
    browser.reset();
    addedRow.current = true;
    action();
  };
  const [panel, setPanel] = useState(null);
  const editingOwner = editingId && local.find(row => String(row.id || row._id) === editingId)?.localOwnerId;
  const syncEnabled = Boolean(artworkOwner && artworkApiReady && (!editingOwner || editingOwner === artworkOwner));
  const sources = useMemo(() => [...new Set(tracksDraft.map(t => t.artworkUrl.trim()).filter(isPlaylistArtwork))],[tracksDraft]);
  useEffect(() => {
    if (!editorVisible || !syncEnabled) return;
    let active=true;
    const timer = setTimeout(() => (async () => {
      const pairs = [];
      for (const source of sources) {
        if (!active) break;
        pairs.push([source,await cloud.link(source)]);
      }
      return pairs;
    })()
      .then(pairs => { if (active) setLinks(new Map(pairs)); })
      .catch(() => { if (active) setLinks(new Map()); }),120);
    return () => { active=false; clearTimeout(timer); };
  },[editorVisible,syncEnabled,cloud,sources,syncRevision]);
  const [urlKey, setUrlKey] = useState(null);
  const lastDraft = React.useRef(0);
  React.useEffect(() => {
    const newest = tracksDraft.reduce((n,t) => Math.max(n,t.key), 0);
    if (!editorVisible) {
      lastDraft.current = 0;
      setPanel(null);
      setUrlKey(null);
      return;
    }
    if (newest > lastDraft.current) {
      const blank = tracksDraft.find(t => t.key > lastDraft.current && !t.original && !t.url);
      if (blank) setPanel({ key: blank.key, tab: -1 });
      lastDraft.current = newest;
    }
  }, [editorVisible, tracksDraft]);
  const files = useMemo(() => tracksDraft.map(trackFiles), [tracksDraft]);
  const elementLimit = 1000;
  const [editorError, setEditorError] = useState('');
  const [picking, setPicking] = useState(false);
  const [lyricsEditor, setLyricsEditor] = useState(null);
  const [searchText, setSearchText] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [printPlaylist, setPrintPlaylist] = useState(null);
  const [classicalDetails, setClassicalDetails] = useState({});
  const [collectionDetailsOpen, setCollectionDetailsOpen] = useState(false);
  const [showOtherTracks, setShowOtherTracks] = useState(false);
  const [catalogId, setCatalogId] = useState(null);
  const [workDraft, setWorkDraft] = useState(null);
  const [worksCount, setWorksCount] = useState(0);
  const editorBusy = busy || picking;
  const catalog = local.find(item => String(item.id || item._id) === catalogId);

  const sortable = Platform.OS === 'web';
  const orderKey = collectionOrderKey(collection);
  const [savedCollectionOrder, setSavedCollectionOrder] = useState(() => sortable ? readCollectionOrder(orderKey) : []);
  const [draftCollectionOrder, setDraftCollectionOrder] = useState(null);
  const reordering = draftCollectionOrder !== null;
  const collectionList = React.useRef(null);
  const draggingCollection = React.useRef(null);
  const [dropTarget, setDropTarget] = useState(null);
  const orderedPlaylists = useMemo(() => sortable
    ? applyCollectionOrder(local, draftCollectionOrder ?? savedCollectionOrder)
    : local, [local, savedCollectionOrder, draftCollectionOrder, sortable]);
  const searchIndex = useMemo(() => orderedPlaylists.map(item => ({ item, text: playlistSearchText(item) })), [orderedPlaylists]);
  const searchTerms = useMemo(() => normalizeSearch(searchText).split(/\s+/).filter(Boolean), [searchText]);
  const visiblePlaylists = useMemo(() => searchTerms.length
    ? searchIndex.filter(({ text }) => searchTerms.every(term => text.includes(term))).map(({ item }) => item)
    : orderedPlaylists, [orderedPlaylists, searchIndex, searchTerms]);
  const canReorder = sortable && reordering && !searchTerms.length && orderedPlaylists.length > 1;

  const resetCollectionDrag = useCallback(() => {
    draggingCollection.current = null;
    setDropTarget(null);
  }, []);

  useEffect(() => {
    if (!canReorder) {
      resetCollectionDrag();
      return;
    }

    let frame = null;
    let pointer = null;
    const scrollAtEdge = () => {
      frame = null;
      const scrollNode = collectionList.current?.getScrollableNode?.();
      if (!draggingCollection.current || !pointer || !scrollNode) return;

      const step = collectionScrollStep(pointer, scrollNode.getBoundingClientRect());
      const limit = Math.max(0, scrollNode.scrollHeight - scrollNode.clientHeight);
      const next = Math.max(0, Math.min(limit, scrollNode.scrollTop + step));
      if (!step || next === scrollNode.scrollTop) return;
      scrollNode.scrollTop = next;
      frame = window.requestAnimationFrame(scrollAtEdge);
    };

    const trackPointer = event => {
      if (!draggingCollection.current) return;
      pointer = { x: event.clientX, y: event.clientY };
      if (frame === null) frame = window.requestAnimationFrame(scrollAtEdge);
    };
    const stopScrolling = () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = null;
      pointer = null;
    };
    const finishDrag = () => {
      stopScrolling();
      if (draggingCollection.current) resetCollectionDrag();
    };
    const leaveWindow = event => {
      if (!event.relatedTarget) stopScrolling();
    };

    document.addEventListener('dragover', trackPointer, true);
    document.addEventListener('dragleave', leaveWindow);
    document.addEventListener('dragend', finishDrag);
    document.addEventListener('drop', finishDrag);
    return () => {
      stopScrolling();
      document.removeEventListener('dragover', trackPointer, true);
      document.removeEventListener('dragleave', leaveWindow);
      document.removeEventListener('dragend', finishDrag);
      document.removeEventListener('drop', finishDrag);
    };
  }, [canReorder, resetCollectionDrag]);

  const startCollectionReorder = () => {
    setSearchText('');
    setDraftCollectionOrder(orderedPlaylists.map(collectionId));
  };

  const cancelCollectionReorder = () => {
    resetCollectionDrag();
    setDraftCollectionOrder(null);
  };

  const moveCollection = (source, target, after) => {
    if (!canReorder) return;
    setDraftCollectionOrder(current => {
      if (current === null) return null;
      const ids = applyCollectionOrder(local, current).map(collectionId);
      return reorderCollections(ids, source, target, after);
    });
  };

  const saveCollectionReorder = () => {
    if (!reordering) return;
    const ids = orderedPlaylists.map(collectionId);
    try {
      window.localStorage.setItem(orderKey, JSON.stringify(ids));
      setSavedCollectionOrder(ids);
      cancelCollectionReorder();
    } catch {
      setError('No se pudo guardar el orden en este navegador.');
    }
  };

  // A cover truncated by an older server should use the regular video thumbnail.
  const playablePlaylists = useMemo(() => new Map(local.map(item => [item, {
    ...item,
    coverMode: coverMode(item),
    ...(isClassical ? { artworkUrl: [item.artworkUrl, item.coverImage, item.imageUrl].find(isPlaylistArtwork) || '', coverImage: '', imageUrl: '' } : {}),
    tracks: (item.tracks || []).map(track => track.artworkUrl && !isPlaylistArtwork(track.artworkUrl)
      ? { ...track, artworkUrl: '' } : track),
  }])), [local, isClassical]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const items = await localRepo.list(collection);
      setLocal(items);
    } catch (cause) { setError(`No se pudieron leer las playlists locales: ${explain(cause)}`); }
    finally { setLoading(false); }
  }, [collection]);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    if (!printPlaylist || Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setPrintPlaylist(null);
      return true;
    });
    return () => subscription.remove();
  }, [printPlaylist]);

  const openCreate = () => {
    setModeDraft('first');
    setCoverDraft('');
    setEditingId(null);
    setTitle('');
    setTracksDraft([makeDraft()]);
    setClassicalDetails({});
    setWorksCount(0);
    setCollectionDetailsOpen(true);
    setEditorError('');
    setLyricsEditor(null);
    setEditorVisible(true);
  };
  const openEdit = playlist => {
    setEditingId(String(playlist.id || playlist._id));
    setModeDraft(coverMode(playlist));
    setCoverDraft(picture(playlist));
    setTitle(playlist.title || '');
    setTracksDraft(playlist.tracks?.length ? playlist.tracks.map(track => makeDraft(track)) : [makeDraft()]);
    setClassicalDetails(isClassical
      ? Object.fromEntries(CLASSICAL_FIELDS.map(([key]) => [key, String(playlist[key] || '')]))
      : {});
    setWorksCount(playlist.works?.length || 0);
    setCollectionDetailsOpen(false);
    setEditorError('');
    setLyricsEditor(null);
    setEditorVisible(true);
  };
  const updateDraftTrack = (key, field, value) => setTracksDraft(current =>
    current.map(track => track.key === key ? { ...track, [field]: value } : track));

  const pickTrackLyrics = async (key, translation = false) => {
    if (editorBusy) return;
    setPicking(true);
    setEditorError('');
    try {
      // iOS does not consistently assign a MIME type to .lrc files.
      const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      const asset = result.assets?.[0];
      if (result.canceled || !asset?.uri) return;
      const fileName = asset.name || 'lyrics.lrc';
      if (!/\.lrc$/i.test(fileName)) throw new Error('Selecciona un archivo con extensión .lrc.');
      if (asset.size > MAX_LRC_BYTES) throw new Error('El archivo LRC no puede superar 512 KB.');
      const response = asset.file ? null : await fetch(asset.uri);
      if (response && !response.ok) throw new Error('No se pudo leer el archivo LRC.');
      const text = asset.file ? await asset.file.text() : await response.text();
      lyricsFileSize(fileName, text);
      if (translation) {
        updateDraftTrack(key, 'translation', { fileName, text });
        return;
      }
      updateDraftTrack(key, 'lyrics', { fileName, text });
      setLyricsEditor({ key, fileName, text });
    } catch (cause) { setEditorError(explain(cause)); }
    finally { setPicking(false); }
  };

  const openTrackLyrics = async track => {
    if (editorBusy) return;
    setPicking(true);
    setEditorError('');
    try {
      const originalTrack = originalTrackFor(track);
      const original = track.lyrics === undefined && originalTrack
        ? await getLocalLyrics(originalTrack) : null;
      const lyrics = track.lyrics || original;
      setLyricsEditor({
        key: track.key,
        fileName: lyrics?.fileName || originalTrack?.lyricsFileName || 'lyrics.lrc',
        text: lyrics?.text ?? '',
      });
    } catch (cause) { setEditorError(explain(cause)); }
    finally { setPicking(false); }
  };

  const changeLyricsText = (editor, text) => {
    setLyricsEditor({ ...editor, text });
    updateDraftTrack(editor.key, 'lyrics', { fileName: editor.fileName, text });
  };

  const clearTrackLyrics = key => {
    if (lyricsEditor?.key === key) setLyricsEditor(null);
    updateDraftTrack(key, 'lyrics', null);
  };

  const pickTrackArtwork = async key => {
    if (editorBusy) return;
    setPicking(true);
    setEditorError('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], exif: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      if (key === null) {
        const asset = result.assets[0];
        const blob = Platform.OS === 'web' && asset.file ? URL.createObjectURL(asset.file) : null;
        try {
          const uri = blob || asset.uri;
          const {width,height} = await getPlaylistArtworkSize(uri);
          const side = Math.min(width,height);
          const actions = [{crop:{originX:Math.floor((width-side)/2),originY:Math.floor((height-side)/2),width:side,height:side}}];
          if (side > 512) actions.push({resize:{width:512,height:512}});
          const image = await manipulateAsync(uri,actions,{format:SaveFormat.PNG,base64:true});
          if (image.width !== image.height || image.width > 512) throw new Error('No se pudo recortar la imagen.');
          setCoverDraft(playlistArtworkFromImage(image));
          setModeDraft('custom');
        } finally { if (blob) URL.revokeObjectURL(blob); }
        return;
      }
      const artworkUrl = await preparePickedPlaylistArtwork(result.assets[0]);
      updateDraftTrack(key, 'artworkUrl', artworkUrl);
    } catch (cause) { setEditorError(explain(cause)); }
    finally { setPicking(false); }
  };

  const removeDraftTrack = index => setTracksDraft(current => current.length <= 1 ? current : current.filter((_, i) => i !== index));
  const savePlaylist = async () => {
    if (editorBusy) return;
    setBusy(true); setError(''); setEditorError('');
    try {
      const { playlist, lyricsChanges } = parseDraft(title, tracksDraft, collection, classicalDetails);
      if (modeDraft === 'custom' && !coverDraft) throw new Error('Elige una imagen para la playlist.');
      Object.assign(playlist,{coverMode:modeDraft,artworkUrl:modeDraft === 'custom' ? coverDraft : '',coverImage:'',imageUrl:''});
      const originalCovers = new Set(tracksDraft.map(track => track.original?.artworkUrl));
      for (const [index, track] of playlist.tracks.entries()) {
        // Download external images in the sync queue, so offline edits can still be saved.
        if (!track.artworkUrl || originalCovers.has(track.artworkUrl) ||
            (/^https:/i.test(track.artworkUrl) && syncEnabled)) continue;
        try {
          track.artworkUrl = await preparePlaylistArtwork(track.artworkUrl);
        } catch (cause) {
          throw new Error(`Carátula de ${collection === 'classical' ? 'la pista' : 'el elemento'} ${index + 1}. ${explain(cause)}`);
        }
      }
      await localRepo.saveWithLyrics(editingId || undefined, {
        ...playlist,
        ...(!editingId && playlistOwnerId ? { localOwnerId: playlistOwnerId } : {}),
      }, lyricsChanges);
      setEditorVisible(false);
      await refresh();
      if (syncEnabled) {
        const covers = [...new Set([playlist,...playlist.tracks].map(t=>t.artworkUrl).filter(isPlaylistArtwork))];
        if (covers.length) {
          setMessage('Playlist guardada en el dispositivo. Sincronizando carátulas…');
          try {
            const fallback = [];
            for (const image of covers) if (!await cloud.remember(image)) fallback.push(image);
            void (async () => {
              for (const image of fallback) await cloud.upload(image);
              setMessage('Playlist guardada en el dispositivo.');
              await syncCovers();
            })().catch(() => setError('Playlist guardada localmente. Vuelve a guardar con conexión para subir las imágenes.'));
          } catch {
            setMessage('Playlist guardada localmente. Vuelve a guardar para sincronizar las carátulas.');
          }
        }
      }
    } catch (cause) { setEditorError(explain(cause)); }
    finally { setBusy(false); }
  };

  const pickBackup = async () => {
    if (busy) return;
    setBusy(true);
    setError(''); setMessage('');
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/zip', 'application/x-zip-compressed', 'application/json'],
        copyToCacheDirectory: true,
      });
      const asset = picked.assets?.[0];
      if (picked.canceled || !asset) return;
      const payload = await readPlaylistImportAsset(asset);
      await privateArtwork(artworkOwner,runWithSession).restore(payload);
      const playlists = validatePlaylistImport(payload, backupType, { preserveArtwork: true });
      if (!playlists.length) throw new Error('El archivo no contiene listas.');
      setImportConfirmation(false);
      setPendingImport({ name: asset.name, version: payload.version, playlists });
    } catch (cause) { setError(`No se pudo leer el respaldo: ${explain(cause)}`); }
    finally { setBusy(false); }
  };

  const closeImportDialog = () => {
    setImportConfirmation(null);
    setPendingImport(null);
  };

  const importBackup = async () => {
    if (busy || !pendingImport || importConfirmation === null) return;
    const replace = importConfirmation;
    setImportConfirmation(null);
    const { playlists } = pendingImport;
    setBusy(true);
    setPendingImport(null);
    try {
      const result = await importPlaylistsLocally({ playlists, collection, replace });
      await refresh();
      const counts = `Añadidas: ${result.added} · Duplicadas omitidas: ${result.skipped} · Letras LRC restauradas: ${result.lyricsRestored}`;
      setMessage(replace ? `Reemplazo local completado. Listas anteriores retiradas: ${result.replaced}. ${counts}.` : `Importación combinada. ${counts}.`);
    } catch (cause) { setError(`No se pudo importar el respaldo: ${explain(cause)}`); }
    finally { setBusy(false); }
  };

  const requestExport = item => {
    if (busy || !item) return;
    const suggestedName = `shopp-${item.title || screenTitle}`;
    setExportNameFocused(false);
    setExportName(normalizePlaylistFilename(suggestedName));
    const canUpload = Boolean(artworkOwner && artworkApiReady && (!item.localOwnerId || item.localOwnerId === artworkOwner));
    setExportRequest({ item, canUpload, mode: canUpload ? 'url' : 'base64' });
  };

  const confirmExport = async () => {
    if (busy || !exportRequest || !normalizePlaylistFilename(exportName)) return;
    const { item, mode } = exportRequest;
    setExportRequest(null);
    setBusy(true);
    setError(''); setMessage('');
    try {

      const prepared = await prepareExportPlaylist(item, mode, cloud);
      const backup = await makePlaylistBackupV2(
        [prepared],
        backupType,
        { single: true, allowRemoteLyrics: false },
      );
      if (mode === 'url') {
        const covers = [backup,...backup.tracks].filter(entry => entry.artworkUrl);
        for (const [index,entry] of covers.entries()) {
          try {
            entry.artworkUrl = await cloud.upload(entry.artworkUrl);
          } catch (error) {
            if (error.code !== 'network_error' || Platform.OS !== 'web') throw error;
            for (const remaining of covers.slice(index)) {
              if (!await cloud.remember(remaining.artworkUrl)) throw error;
            }
            throw new Error('Sin conexión al servidor. Las imágenes quedan pendientes de sincronización. Vuelve a exportar al recuperar la conexión o elige Base64.');
          }
        }
        if (covers.length) backup.artworkStorage = 'shopp-private-v1';
      }
      if (mode === 'base64' && Platform.OS === 'web') {
        await verifyArtworkBackup(backup);
      }
      const saved = await savePlaylistJson(exportName, backup);
      if (saved) {
        setMessage(`Copia JSON v2 exportada de «${item.title || screenTitle}».`);
      }
    } catch (cause) { setError(explain(cause)); }
    finally { setBusy(false); }
  };

  const deletePlaylist = async item => {
    const id = String(item.id || item._id);
    const remove = async () => {
      setBusy(true); setError(''); setMessage('');
      try {
        await localRepo.remove(id);
        await refresh();
      } catch (cause) { setError(explain(cause)); }
      finally { setBusy(false); }
    };
    safeConfirm('Borrar playlist', `¿Borrar «${item.title}» de este dispositivo?`, remove, {
      confirmText: 'Borrar', destructive: true,
    });
  };

  const trackKinds = isClassical
    ? [['single', 'Obra', 'Una obra, movimiento o interpretación individual.'], ['album', 'Playlist de YouTube', 'Una playlist de YouTube con varios movimientos u obras.']]
    : [['single', 'Single', 'Una canción o vídeo individual de YouTube.'], ['album', 'Álbum', 'Una playlist de YouTube con varias canciones.']];
  const addTrack = kind => setTracksDraft(current => {
    const last = current[current.length - 1];
    if (last && !last.concertId && !last.original && !last.title.trim() && !last.url.trim() && !last.artworkUrl.trim() && !last.translation && !last.lyrics) {
      return [...current.slice(0, -1), { ...last, kind }];
    }
    return concertGroups(current).length < elementLimit && current.length < 1000 ? [...current, makeDraft(null, kind)] : current;
  });

  const newConcertId = () => `concert-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const addConcert = () => setTracksDraft(current => {
    const last = current[current.length - 1];
    const base = last && !last.concertId && !last.original && !last.title.trim() && !last.url.trim() && !last.artworkUrl.trim() && !last.translation && !last.lyrics ? current.slice(0, -1) : current;
    if (concertGroups(base).length >= elementLimit || base.length + 3 > 1000) return current;
    const concertId = newConcertId();
    return [...base, ...Array.from({ length: 3 }, (_, i) => ({
      ...makeDraft(), concertId, concertTitle: '', title: ['I. ', 'II. ', 'III. '][i],
    }))];
  });
  const addMovement = id => setTracksDraft(current => {
    const group = concertGroups(current).find(g => g.id === id);
    if (!group || group.tracks.length >= 100 || current.length >= 1000) return current;
    const next = [...current];
    next.splice(group.start + group.tracks.length, 0, { ...makeDraft(), concertId: id, concertTitle: group.title });
    return next;
  });
  const renameConcert = (id, value) => setTracksDraft(current => current.map(track =>
    track.concertId === id ? { ...track, concertTitle: value } : track));
  const groupThree = start => setTracksDraft(current => groupExistingMovements(current, start, 3,
    newConcertId(), current[start].title.split(/\s+[–—-]\s+/)[0] || ''));
  const removeConcert = id => safeConfirm('Quitar concierto', 'Se quitarán todos sus movimientos de la colección.', () =>
    setTracksDraft(current => {
      const remaining = current.filter(track => track.concertId !== id);
      return remaining.length ? remaining : [makeDraft()];
    }), { confirmText: 'Quitar', destructive: true });
  const updateCard = async (item, changes) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const saved = await localRepo.update(String(item.id || item._id), changes, {
        unassignedOnly: Boolean(changes.localOwnerId && !item.localOwnerId),
      });
      setLocal(current => current.map(entry => (entry.id || entry._id) === (saved.id || saved._id) ? saved : entry));
      setWorkDraft(null);
    } catch (cause) {
      setError(explain(cause));
    } finally {
      setBusy(false);
    }
  };

  const originalWork = workDraft?.id
    ? catalog?.works?.find(work => work.id === workDraft.id) : emptyWork;
  const workChanged = !!workDraft && (workDraft.title !== originalWork?.title ||
    JSON.stringify(workDraft.trackKeys) !== JSON.stringify(originalWork?.trackKeys));
  const openWork = (next, closeCatalog = false) => {
    if (busy) return;
    const change = () => {
      setWorkDraft(next);
      setShowOtherTracks(!next?.id);
      if (closeCatalog) setCatalogId(null);
    };
    if (!workChanged) return change();
    safeConfirm('Cambios sin guardar', '¿Descartar los cambios de esta obra?', change,
      { confirmText: 'Descartar', destructive: true });
  };

  const saveWork = () => {
    if (!catalog || !workDraft?.title.trim() || !workDraft.trackKeys.length) return;
    const works = catalog.works || [];
    if (!workDraft.id && works.length >= 1000) return;
    const saved = {
      ...workDraft, title: workDraft.title.trim(),
      id: workDraft.id || `work-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    };
    const next = workDraft.id ? works.map(work => work.id === saved.id ? saved : work) : [...works, saved];
    return updateCard(catalog, { works: next });
  };

  const explainLock = item => {
    if (!playlistOwnerId) {
      safeAlert('Compartir', 'No se ha identificado tu cuenta. Vuelve a iniciar sesión para compartir.');
      return;
    }
    safeConfirm('Playlist vinculada a otra cuenta',
      'El identificador guardado no coincide con tu cuenta actual. Puedes entrar con la cuenta original o, si la lista es tuya, crear una copia privada. El original se conservará.',
      async () => {
        if (busy) return;
        setBusy(true);
        setError('');
        try {
          const original = await localRepo.get(item.id || item._id);
          if (!original || original.localOwnerId !== item.localOwnerId || original.collectionType !== collection) {
            throw new Error('La playlist ha cambiado. Vuelve a abrir la colección.');
          }
          const { id, _id, createdAt, updatedAt, ...content } = original;
          const title = original.title + ' (copia)';
          await localRepo.create({ ...content, title, localOwnerId: playlistOwnerId, shareable: false });
          setSearchText('');
          await refresh();
          safeAlert('Copia privada creada', 'Marca «Compartir» en «' + title + '» cuando quieras utilizarla en el chat.');
        } catch (cause) {
          safeAlert('No se pudo crear la copia', explain(cause));
        } finally {
          setBusy(false);
        }
      }, { confirmText: 'Crear copia privada' });
  };

  const renderItem = ({ item, index }) => {
    const canToggleShare = Boolean(playlistOwnerId) && (!item.localOwnerId || item.localOwnerId === playlistOwnerId);
    const card = (
        <CustomYouTubePlaylistPlayer
          playlist={playablePlaylists.get(item)}
          style={styles.playlistCard}
          userName={item.title}
          dateLabel={new Date(item.updatedAt || Date.now()).toLocaleDateString('es-ES')}
          referenceLayout
          compactCollection={compactLayout}
          isClassical={isClassical}
          showItemCount
          canEdit
          canDelete
          onEdit={() => openEdit(item)}
          onDelete={() => deletePlaylist(item)}
          deleting={busy}
          shareable={Boolean(playlistOwnerId) && item.localOwnerId === playlistOwnerId && item.shareable === true}
          showShareControl
          shareDescription={canToggleShare ? "Marca esta playlist como compartible."
            : playlistOwnerId ? "Esta playlist está vinculada a otra cuenta."
              : "Inicia sesión para marcar esta playlist como compartible."}
          onShareLocked={() => explainLock(item)}
          onToggleShareable={canToggleShare
            ? shareable => updateCard(item, { shareable, localOwnerId: playlistOwnerId })
            : undefined}
          worksCount={item.works?.length || 0}
          onOpenCatalog={isClassical ? () => { setCatalogId(String(item.id || item._id)); setWorkDraft(null); setError(''); } : undefined}
          onExport={() => requestExport(item)}
          onCreateCard={() => setPrintPlaylist(playablePlaylists.get(item))}
        />
    );
    if (!canReorder) return card;
    const id = collectionId(item);
    if (compactLayout) {
      return (
        <View style={styles.mobileOrderRow}>
          <View style={styles.mobileOrderButtons}>
            {[-1, 1].map((step) => {
              const adjacent = orderedPlaylists[index + step];
              const label = step < 0 ? 'Subir' : 'Bajar';
              return (
                <Pressable key={step} accessibilityRole="button"
                  accessibilityLabel={`${label} ${item.title}`}
                  disabled={!adjacent}
                  style={[styles.mobileOrderButton, !adjacent && styles.disabled]}
                  onPress={() => moveCollection(id, collectionId(adjacent), step > 0)}>
                  <Ionicons name={step < 0 ? 'chevron-up' : 'chevron-down'} size={19} color="#2563eb" />
                </Pressable>
              );
            })}
          </View>
          <View style={styles.mobileOrderCard}>{card}</View>
        </View>
      );
    }
    const targetSide = dropTarget?.id === id ? dropTarget.side : null;
    const sideOf = event => {
      const row = event.currentTarget.getBoundingClientRect();
      return event.clientY < row.top + row.height / 2 ? 'top' : 'bottom';
    };

    return (
      <div
        style={{ display: 'flex', position: 'relative', alignItems: 'stretch' }}
        onDragOver={event => {
          if (!draggingCollection.current || draggingCollection.current === id) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          const side = sideOf(event);
          setDropTarget(current => current?.id === id && current.side === side ? current : { id, side });
        }}
        onDragLeave={event => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setDropTarget(current => current?.id === id ? null : current);
        }}
        onDrop={event => {
          const source = draggingCollection.current;
          if (!source) return;
          event.preventDefault();
          moveCollection(source, id, sideOf(event) === 'bottom');
          resetCollectionDrag();
        }}
      >
        <button
          type="button"
          draggable
          aria-label={`Reordenar ${item.title}`}
          title="Arrastra para reordenar o usa las flechas del teclado"
          style={{ flex: '0 0 36px', cursor: 'grab', border: '1px solid #dbe2ea', background: '#f8fafc', color: '#475569' }}
          onDragStart={event => {
            draggingCollection.current = id;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', id);
            event.dataTransfer.setDragImage(event.currentTarget.parentElement, 18, 24);
          }}
          onDragEnd={resetCollectionDrag}
          onKeyDown={event => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const down = event.key === 'ArrowDown';
            const adjacent = orderedPlaylists[index + (down ? 1 : -1)];
            if (adjacent) moveCollection(id, collectionId(adjacent), down);
          }}
        >
          <Ionicons name="reorder-three-outline" size={23} color="#475569" />
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>{card}</div>
        {targetSide && <div style={{
          position: 'absolute', [targetSide]: -2, left: 0, right: 0,
          height: 3, background: '#2563eb', pointerEvents: 'none',
        }} />}
      </div>
    );
  };

  const searchHeader = (
    <View>
      <View style={[styles.searchBar, searchFocused && styles.searchBarFocused]}>
        <View style={styles.searchIcon}><Ionicons name="search-outline" size={21} color="#64748b" /></View>
        <TextInput
          value={searchText}
          editable={!reordering}
          onChangeText={setSearchText}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholder={`${searchLabel}…`}
          placeholderTextColor={COLORS.textSoft}
          accessibilityLabel={searchLabel}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          style={styles.searchInput}
        />
        {searchText.length > 0 ? (
          <Pressable onPress={() => setSearchText('')} accessibilityRole="button" accessibilityLabel="Limpiar búsqueda" style={styles.searchIcon}>
            <Ionicons name="close-circle" size={21} color="#64748b" />
          </Pressable>
        ) : <View style={styles.searchIcon} />}
      </View>
      <Text style={styles.searchHelp}>
        {isClassical ? 'Busca por obra, compositor, intérprete, director, orquesta o periodo.' : 'Busca en el título de la lista y de sus elementos.'}
      </Text>
      {!loading && (
        <Text style={styles.searchCount} accessibilityLiveRegion="polite">
          {visiblePlaylists.length}{searchTerms.length > 0 ? ` de ${local.length}` : ''}{' '}
          {isClassical ? (visiblePlaylists.length === 1 ? 'colección' : 'colecciones') : (visiblePlaylists.length === 1 ? 'playlist' : 'playlists')}
        </Text>
      )}
      {reordering ? (
        <View style={styles.reorderActions}>
          <Pressable accessibilityRole="button" onPress={cancelCollectionReorder} style={styles.collectionButton}>
            <Text style={styles.secondaryText}>{compactLayout ? 'Cancelar' : 'Cancelar reordenación'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={saveCollectionReorder} style={styles.collectionButton}>
            <Ionicons name="checkmark-outline" size={19} color="#2563eb" />
            <Text style={styles.secondaryText}>Guardar orden</Text>
          </Pressable>
        </View>
      ) : null}
      {canReorder && <Text style={styles.searchHelp}>
        {compactLayout ? 'Usa las flechas de cada tarjeta para cambiar el orden.' : 'Arrastra por el asa. Acércate al borde de la lista para desplazarla.'}
      </Text>}
    </View>
  );

  if (printPlaylist) {
    return <MusicCardPrintEditor
      playlist={printPlaylist}
      publicationToken={accessToken}
      isClassical={isClassical}
      onBack={() => setPrintPlaylist(null)}
    />;
  }

  const reorderLabel = isClassical ? 'Reordenar colecciones' : 'Reordenar playlists';
  const reorderAction = !loading && sortable && !reordering ? (
    <Pressable accessibilityRole="button" accessibilityLabel={reorderLabel}
      onPress={startCollectionReorder} disabled={local.length < 2}
      style={[styles.collectionButton, local.length < 2 && styles.disabled]}>
      <Ionicons name="reorder-three-outline" size={19} color="#2563eb" />
      {!compactLayout && <Text style={styles.secondaryText}>{reorderLabel}</Text>}
    </Pressable>
  ) : null;
  const importAction = (
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => pickBackup()} style={styles.collectionButton}>
      <Ionicons name="download-outline" size={18} color="#2563eb" />
      <Text style={styles.secondaryText}>Importar</Text>
    </Pressable>
  );
  const createAction = (
    <Pressable accessibilityRole="button" disabled={busy} onPress={openCreate}
      style={[styles.collectionButton, styles.collectionCreate]}>
      <Ionicons name="add-circle-outline" size={19} color="#fff" />
      <Text style={styles.primaryText}>{isClassical ? 'Nueva colección' : 'Nueva playlist'}</Text>
    </Pressable>
  );

  return <SafeAreaView style={styles.root}>
    <View style={styles.collectionHeader}>
      <Pressable accessibilityRole="button" accessibilityLabel="Volver a Compras" onPress={onBack} style={styles.collectionHeaderAction}>
        <Ionicons name="arrow-back" size={22} color="#0f172a" />
      </Pressable>
      <Text style={styles.collectionHeaderTitle}>{compactLayout && !isClassical ? 'Música' : screenTitle}</Text>
      <View style={styles.collectionHeaderAction} />
    </View>
    {compactLayout ? (
      <View style={styles.mobileToolbar}>
        {reorderAction}
        {importAction}
        {createAction}
      </View>
    ) : (
      <View style={styles.collectionToolbar}>
        <View style={styles.collectionHeading}>
          <Text style={styles.collectionTitle}>{isClassical ? 'Mis playlists clásicas' : 'Mis playlists'}</Text>
          <Text style={styles.collectionDescription}>
            {isClassical ? 'Organiza obras, conciertos, intérpretes y grabaciones de YouTube.' : 'Combina canciones individuales y álbumes de YouTube.'}
          </Text>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator
          keyboardShouldPersistTaps="handled"
          style={styles.collectionActionsScroll}
          contentContainerStyle={styles.collectionActions}
        >
          {reorderAction}
          {importAction}
          {createAction}
        </ScrollView>
      </View>
    )}

    <View style={styles.collectionStatus}>
      <Ionicons name="information-circle-outline" size={17} color="#92400e" />
      <Text style={styles.collectionStatusText}>
        Almacenamiento en este dispositivo · Disponible sin conexión
      </Text>
    </View>
    {message ? <Text style={styles.notice}>{message}</Text> : null}
    {error ? <Text style={styles.error}>{error}</Text> : null}
    <FlatList
      ref={collectionList}
      data={visiblePlaylists}
      keyExtractor={item => String(item.id || item._id)}
      renderItem={renderItem}
      contentContainerStyle={[styles.list, isClassical && styles.classicalList]}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={searchHeader}
      ListEmptyComponent={loading ? (
        <ActivityIndicator style={styles.loadingIndicator} size="large" color="#2563eb" />
      ) : (
        <Text style={styles.empty}>
          {searchTerms.length ? 'No hay resultados para esta búsqueda.' : isClassical
            ? 'No hay colecciones clásicas locales. Importa un ZIP/JSON o crea una colección.'
            : 'No hay playlists musicales locales. Importa un ZIP/JSON o crea una playlist.'}
        </Text>
      )}
      refreshing={loading}
      onRefresh={refresh}
    />
    {catalog && (
      <Modal visible transparent animationType="fade" onRequestClose={() => openWork(null, true)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modal, styles.importDialog]}>
            <Text style={styles.modalTitle}>Catálogo de obras</Text>
            <Text style={styles.modalSubtitle}>{catalog.title}</Text>
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
            <ScrollView style={styles.cardPicker} keyboardShouldPersistTaps="handled">
              {[...(catalog.works || []), ...((catalog.works?.length || 0) < 1000 ? [emptyWork] : [])].map(work => {
                const expanded = !!workDraft && workDraft.id === work.id;
                const keys = expanded ? workDraft.trackKeys : work.trackKeys;
                const count = keys.length;
                return (
                  <View key={work.id || 'new-work'} style={{ marginBottom: 8 }}>
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
                      disabled={busy} onPress={() => openWork(expanded ? null : work)}
                      style={[styles.secondary, { paddingVertical: 10, backgroundColor: expanded ? '#eff6ff' : '#fff' }]}>
                      <Ionicons name={expanded ? 'chevron-down' : 'chevron-forward'} size={18} color="#2563eb" />
                      <Text style={[styles.secondaryText, { flex: 1 }]}>{work.id ? work.title : 'Nueva obra'}</Text>
                      {!!work.id && <Text style={styles.hint}>{count} {count === 1 ? 'pista' : 'pistas'}</Text>}
                    </Pressable>
                    {expanded && <View style={{ borderWidth: 1, borderTopWidth: 0, borderColor: '#bfdbfe', padding: 10, gap: 7 }}>
                      <TextInput placeholderTextColor={COLORS.textSoft} accessibilityLabel="Título de la obra" placeholder="Título de la obra" style={styles.input} maxLength={300}
                        value={workDraft.title} editable={!busy} onChangeText={title => setWorkDraft(current => ({ ...current, title }))} />
                      {catalog.tracks.map((track, index) => {
                        const key = trackKey(track);
                        if (!key || (!showOtherTracks && !work.trackKeys.includes(key) && !keys.includes(key))) return null;
                        const selected = workDraft.trackKeys.includes(key);
                        return (
                          <Pressable key={key + ':' + index} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}
                            disabled={busy} style={[styles.secondary, styles.cardChoice, { marginBottom: 0 }]}
                            onPress={() => setWorkDraft(current => ({ ...current, trackKeys: selected
                              ? current.trackKeys.filter(id => id !== key) : [...current.trackKeys, key] }))}>
                            <Ionicons name={selected ? 'checkbox' : 'square-outline'} size={19} color="#2563eb" />
                            <Text style={{ flex: 1, color: '#1e293b', lineHeight: 20 }}>{index + 1}. {track.title || key}</Text>
                          </Pressable>
                        );
                      })}
                      {!!work.id && <Pressable accessibilityRole="button" disabled={busy}
                        onPress={() => setShowOtherTracks(value => !value)} style={styles.secondary}>
                        <Text style={styles.secondaryText}>{showOtherTracks ? 'Ocultar pistas sin asignar' : 'Mostrar todas las pistas'}</Text>
                      </Pressable>}
                      <Text style={styles.hint}>{count
                        ? 'Las pistas desmarcadas se quitarán solo de esta obra al guardar.'
                        : 'Marca al menos una pista para guardar la obra.'}</Text>
                      <Pressable accessibilityRole="button" disabled={busy || !workDraft.title.trim() || !workDraft.trackKeys.length}
                        onPress={saveWork} style={styles.primary}><Text style={styles.primaryText}>Guardar obra</Text></Pressable>
                      {workDraft.id && (
                        <Pressable accessibilityRole="button" disabled={busy} style={styles.secondary}
                          onPress={() => safeConfirm('Quitar obra del catálogo', `¿Quitar «${workDraft.title}»?`,
                            () => updateCard(catalog, { works: catalog.works.filter(work => work.id !== workDraft.id) }),
                            { confirmText: 'Quitar', destructive: true })}>
                          <Text style={styles.removeMediaText}>Quitar obra</Text>
                        </Pressable>
                      )}
                      <Pressable accessibilityRole="button" disabled={busy} style={styles.secondary}
                        onPress={() => openWork(null)}><Text style={styles.secondaryText}>Cancelar</Text></Pressable>
                    </View>}
                  </View>
                );
              })}
            </ScrollView>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => openWork(null, true)} style={styles.secondary}>
              <Text style={styles.secondaryText}>Cerrar</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    )}
    {exportRequest ? (
      <Modal visible transparent animationType="fade" onRequestClose={() => setExportRequest(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.exportDialog} accessibilityViewIsModal>
            <View style={styles.exportHeader}>
              <View style={styles.exportIcon}>
                <Ionicons name="document-text-outline" size={23} color="#2563eb" />
              </View>
              <View style={styles.exportHeading}>
                <Text accessibilityRole="header" style={styles.exportTitle}>
                  Exportar JSON
                </Text>
                <Text numberOfLines={2} style={styles.exportSubtitle}>
                  {exportRequest.item.title || screenTitle}
                </Text>
              </View>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.exportBody}>
              <Text style={styles.exportLabel}>Nombre del archivo</Text>
              <View style={[styles.exportInputFrame, exportNameFocused && styles.exportInputFocused]}>
                <Ionicons name="document-outline" size={18} color="#64748b" />
                <TextInput
                  placeholder="shopp-playlist.json"
                  placeholderTextColor={COLORS.textSoft}
                  accessibilityLabel="Nombre del archivo"
                  autoFocus
                  selectTextOnFocus
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={exportName}
                  onChangeText={setExportName}
                  onFocus={() => setExportNameFocused(true)}
                  onBlur={() => setExportNameFocused(false)}
                  onSubmitEditing={confirmExport}
                  returnKeyType="done"
                  style={styles.exportInput}
                />
              </View>
              <Text style={styles.exportLabel}>Carátulas</Text>
              {[['url','URL privada'],['base64','Incluir en Base64'],['none','Sin carátulas']].map(([mode,label]) => {
                const disabled = mode === 'url' && !exportRequest.canUpload;
                const selected = exportRequest.mode === mode;
                return <Pressable key={mode} accessibilityRole="radio" disabled={disabled}
                  accessibilityState={{checked:selected,disabled}}
                  onPress={() => setExportRequest(prev => prev && ({...prev,mode}))}
                  style={{flexDirection:'row',alignItems:'center',gap:8,minHeight:44,opacity:disabled ? 0.5 : 1}}>
                  <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={21} color="#2563eb" />
                  <Text style={styles.exportLabel}>{label}</Text>
                </Pressable>;
              })}
              <Text style={styles.exportHint}>{exportRequest.mode === 'url'
                ? 'Se usarán las imágenes de tu cuenta y se subirán las pendientes. Para importarlas necesitas la misma cuenta y servidor.' +
                  (localArtworkApi ? ' Estás usando localhost. Para otro dispositivo elige Base64.' : '')
                : exportRequest.mode === 'base64' ? 'Copia con imágenes para compartir o usar sin conexión.' : 'El JSON conservará las letras y traducciones disponibles.'}</Text>
              {!normalizePlaylistFilename(exportName) ? (
                <Text accessibilityLiveRegion="polite" style={styles.exportError}>
                  Escribe un nombre de archivo válido.
                </Text>
              ) : normalizePlaylistFilename(exportName) !== exportName ? (
                <Text accessibilityLiveRegion="polite" style={styles.exportHint}>
                  Se guardará como: {normalizePlaylistFilename(exportName)}
                </Text>
              ) : null}
            </ScrollView>

            <View style={styles.exportActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setExportRequest(null)}
                style={({ pressed }) => [styles.exportCancel, pressed && styles.exportCancelPressed]}>
                <Text style={styles.exportCancelText}>Cancelar</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: busy || !normalizePlaylistFilename(exportName) }}
                onPress={confirmExport}
                disabled={busy || !normalizePlaylistFilename(exportName)}
                style={({ pressed }) => [styles.exportSubmit, pressed && styles.exportSubmitPressed,
                  (busy || !normalizePlaylistFilename(exportName)) && styles.disabled]}>
                <Ionicons name="download-outline" size={18} color="#fff" />
                <Text style={styles.exportSubmitText}>Exportar</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    ) : null}
    {pendingImport ? (
      <Modal visible transparent animationType="fade" onRequestClose={closeImportDialog}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modal, styles.importDialog]}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeading}>
                <Text style={styles.modalTitle}>Importar {isClassical ? 'colecciones clásicas' : 'playlists'}</Text>
                <Text style={styles.modalSubtitle} numberOfLines={2}>
                  {pendingImport.name} · {pendingImport.playlists.length} {isClassical ? 'colecciones' : 'playlists'}
                </Text>
              </View>
            </View>
            <ScrollView style={{ flexShrink: 1 }}>
            {pendingImport.version === 1 && <Text style={styles.hint}>El JSON v1 no incluye letras LRC.</Text>}
            {[false, true].map(replace => (
              <Pressable key={String(replace)} accessibilityRole="radio"
                accessibilityState={{checked: importConfirmation === replace}}
                onPress={() => setImportConfirmation(replace)}
                style={[styles.secondary, styles.importOption, replace && styles.importReplace]}>
                <Ionicons name={importConfirmation === replace ? 'radio-button-on' : 'radio-button-off'}
                  size={20} color={replace ? '#b91c1c' : '#1d4ed8'} />
                <View style={styles.modalHeading}>
                  <Text style={replace ? styles.importReplaceTitle : styles.secondaryText}>
                    {replace ? 'Reemplazar en este dispositivo' : 'Combinar'}
                  </Text>
                  <Text style={styles.hint}>{replace
                    ? 'Sustituye todas las listas locales de esta sección, incluidas las vinculadas a otras cuentas.'
                    : 'Conserva las listas actuales y omite duplicados.'}</Text>
                </View>
              </Pressable>
            ))}
            {importConfirmation && <Text accessibilityRole="alert" style={styles.importReplaceTitle}>
              {local.length > pendingImport.playlists.length ? '¡Atención! Se reducirá la colección. ' : ''}
              Se retirarán {local.length} listas y se importarán hasta {pendingImport.playlists.length}. Este cambio es irreversible. Exporta tus listas antes de continuar si quieres conservarlas.
            </Text>}
            </ScrollView>
            <View style={styles.modalActions}>
              <Pressable accessibilityRole="button" onPress={closeImportDialog} style={styles.secondary}>
                <Text style={styles.secondaryText}>Cancelar</Text>
              </Pressable>
              {importConfirmation !== null ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={importBackup}
                  style={[styles.secondary, importConfirmation && styles.importReplace]}>
                  <Text style={importConfirmation ? styles.importReplaceTitle : styles.secondaryText}>
                    {importConfirmation ? 'Sí, reemplazar' : 'Combinar listas'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      </Modal>
    ) : null}
    <Modal visible={editorVisible} transparent animationType="fade" onRequestClose={() => !editorBusy && (orderingTracks ? cancelOrder() : setEditorVisible(false))}>
      <View style={styles.modalBackdrop}><View style={[styles.modal, styles.collectionEditor]}>
        <View style={styles.modalHeader}>
          <View style={styles.modalHeading}>
            <Text style={styles.modalTitle}>{orderingTracks ? (orderingTracks.start !== null ? "Reordenar movimientos" : isClassical ? "Reordenar obras" : "Reordenar canciones") : isClassical
              ? (editingId ? 'Editar colección clásica' : 'Nueva colección clásica')
              : (editingId ? 'Editar playlist' : 'Nueva playlist')}</Text>
            {!orderingTracks && <Text style={styles.modalSubtitle}>{isClassical ? 'Añade obras, playlists o conciertos mediante sus enlaces de YouTube.' : 'Añade singles o álbumes mediante sus enlaces de YouTube.'}</Text>}
          </View>
          {!orderingTracks && (width < 620 ? (
            <Pressable accessibilityRole="button"
              accessibilityLabel={isClassical ? "Reordenar obras" : "Reordenar canciones"}
              disabled={editorBusy || draftGroups.length < 2}
              style={[styles.closeButton, (editorBusy || draftGroups.length < 2) && styles.disabled]}
              onPress={() => beginOrder(null)}>
              <Ionicons name="reorder-three-outline" size={24} color="#1d4ed8" />
            </Pressable>
          ) : (
            <ClassicalTrackOrderButton label={isClassical ? "Reordenar obras" : "Reordenar canciones"}
              disabled={editorBusy || draftGroups.length < 2}
              onPress={() => beginOrder(null)} />
          ))}
          <Pressable accessibilityRole="button" accessibilityLabel={orderingTracks ? "Cancelar orden" : "Cerrar editor"} disabled={editorBusy} onPress={orderingTracks ? cancelOrder : () => setEditorVisible(false)} style={styles.closeButton}><Ionicons name="close" size={22} color="#475569" /></Pressable>
        </View>
        {editorError ? <Text accessibilityRole="alert" style={styles.error}>{editorError}</Text> : null}
        {orderingTracks ? (
          <ClassicalTrackOrder tracks={orderingTracks.rows}
            onMove={(from,to) => setOrderingTracks(prev => prev && ({
              ...prev, rows: moveClassicalTrack(prev.rows,from,to),
            }))}
            onCancel={cancelOrder} onDone={applyOrder} />
        ) : (
          <>
        <FlatList ref={editorList} style={styles.editorScroll} contentContainerStyle={styles.editorContent}
          keyboardShouldPersistTaps="handled" initialNumToRender={6} maxToRenderPerBatch={6} windowSize={5}
          data={browser.matches} keyExtractor={({group})=>String(group.id || group.key)}
          onContentSizeChange={() => {
            if (addedRow.current) {
              addedRow.current = false;
              editorList.current?.scrollToEnd({animated:false});
            }
          }}
          ListHeaderComponent={<View>
            <View style={styles.kindRow}>
              {trackKinds.map(([kind, label, hint]) => (
                <Pressable key={kind} accessibilityRole="button" accessibilityLabel={`Añadir ${label}`}
                  onPress={() => addAndReveal(() => addTrack(kind))} disabled={editorBusy || tracksDraft.length >= elementLimit} style={styles.kindCard}>
                  <Ionicons name={kind === 'single' ? 'musical-note-outline' : 'albums-outline'} size={22} color="#2563eb" />
                  <View style={styles.modalHeading}><Text style={styles.secondaryText}>{label}</Text><Text style={styles.hint}>{hint}</Text></View>
                </Pressable>
              ))}
            </View>
            {isClassical && <Pressable accessibilityRole="button" onPress={() => addAndReveal(addConcert)} disabled={editorBusy || tracksDraft.length > 997} style={[styles.kindCard, { marginBottom: 10, flexBasis: "auto", flexGrow: 0 }]}>
              <Ionicons name="albums-outline" size={22} color="#2563eb" />
              <View style={styles.modalHeading}><Text style={styles.secondaryText}>Concierto · varios vídeos</Text><Text style={styles.hint}>Tres movimientos iniciales. Puedes añadir o quitar movimientos.</Text></View>
            </Pressable>}
          {isClassical && (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: collectionDetailsOpen }}
              onPress={() => setCollectionDetailsOpen(value => !value)} style={styles.detailsToggle}>
              <View style={styles.modalHeading}>
                <Text style={styles.fieldLabel}>Datos de la colección</Text>
                <Text numberOfLines={2} style={styles.hint}>{[title, ...CLASSICAL_FIELDS.map(([key]) => classicalDetails[key])].filter(Boolean).join(' · ')}</Text>
              </View>
              <Ionicons name={collectionDetailsOpen ? 'chevron-up' : 'chevron-down'} size={19} color="#2563eb" />
            </Pressable>
          )}
          <View style={[styles.playlistTitleSection, isClassical && !collectionDetailsOpen && { display: 'none' }]}>
            <Text style={styles.fieldLabel}>{isClassical ? 'Nombre de la colección' : 'Nombre de la playlist'}</Text>
            <TextInput placeholderTextColor={COLORS.textSoft} value={title} onChangeText={setTitle} placeholder={isClassical ? 'Ej.: Conciertos para piano' : 'Ej.: Mis canciones favoritas'} style={styles.input} maxLength={120} editable={!editorBusy} />
            <Text style={styles.fieldLabel}>Carátula de la playlist</Text>
            <View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>
              {Object.entries(modes).map(([key,label])=>(
                <Pressable key={key} accessibilityRole="radio" accessibilityState={{checked:key===modeDraft}}
                  disabled={editorBusy} onPress={()=>setModeDraft(key)}
                  style={{padding:10,backgroundColor:key===modeDraft?'#1d4ed8':'#edf3fa'}}>
                  <Text style={{color:key===modeDraft?'white':'#294462'}}>{label}</Text>
                </Pressable>
              ))}
            </View>
            {modeDraft !== 'none' && <View style={{flexDirection:'row',gap:12,alignItems:'center',marginVertical:8}}>
              <PlaylistCover item={{coverMode:modeDraft,artworkUrl:coverDraft,tracks:tracksDraft}}/>
              <View style={{flex:1}}>
                {modeDraft==='custom' && <Pressable disabled={editorBusy} onPress={()=>pickTrackArtwork(null)} style={{paddingVertical:10}}>
                  <Text style={{color:'#1d4ed8',fontWeight:'600'}}>{coverDraft?'Cambiar imagen':'Elegir imagen'}</Text>
                </Pressable>}
                <Text style={styles.hint}>{modeDraft==='custom'?'Recorte central cuadrado de hasta 512 × 512 px.':modeDraft==='first'?'Se usa la primera pista.':'Se usan las cuatro primeras pistas en orden.'}</Text>
              </View>
            </View>}
            {isClassical ? (
              <View style={styles.classicalDetails}>
                {CLASSICAL_FIELDS.map(([key, label]) => (
                  <View key={key} style={styles.classicalField}>
                    <Text style={styles.fieldLabel}>{label}</Text>
                    <TextInput
                      placeholderTextColor={COLORS.textSoft}
                      accessibilityLabel={label}
                      value={classicalDetails[key] || ''}
                      onChangeText={value => setClassicalDetails(details => ({ ...details, [key]: value }))}
                      maxLength={key === 'year' ? 20 : 120}
                      style={styles.input}
                      editable={!editorBusy}
                    />
                  </View>
                ))}
                {worksCount > 0 ? <Text style={styles.hint}>{worksCount} {worksCount === 1 ? 'obra en el catálogo' : 'obras en el catálogo'}</Text> : null}
              </View>
            ) : null}
          </View>
          <View style={styles.trackSectionHeader}><View style={{flex:1}}><Text style={styles.fieldLabel}>{isClassical ? 'Obras, playlists y conciertos' : 'Canciones y álbumes'}</Text><Text style={styles.hint}>{isClassical ? 'Cada concierto cuenta como una sola obra.' : 'Añade un vídeo o una playlist de YouTube por elemento.'}</Text></View><Text style={styles.trackCount}>{draftGroups.length} / {elementLimit}</Text></View>
          <View style={[styles.mediaActions, { marginBottom: 12 }]}>
            {['Carátulas','Letras','Traducciones'].map((name,i) =>
              <Text key={name} style={{ color:'#475569', fontWeight:'600' }}>{name} {files.filter(row => row[i]).length}/{files.length}</Text>)}
          </View>
          {(draftGroups.length > 10 || browser.query || browser.disc || browser.discs.length > 0) &&
            <TrackBrowser browser={browser} />}
          </View>}
          ListEmptyComponent={<Text style={styles.hint}>No hay pistas que coincidan.</Text>}
          renderItem={({item:{group,groupIndex}}) => (
            <View key={group.id || group.key} style={group.id ? styles.concertEditor : undefined}>
              {group.id ? <View style={{ gap: 8, marginBottom: 10 }}>
                <Text style={styles.fieldLabel}>CONCIERTO {groupIndex + 1} · {group.tracks.length} movimientos</Text>
                <TextInput value={group.title || ''} onChangeText={value => renameConcert(group.id, value)} placeholder="Título del concierto" style={styles.input} maxLength={120} editable={!editorBusy} />
                <View style={styles.mediaActions}>
                  {group.tracks.length > 1 && <ClassicalTrackOrderButton label="Reordenar movimientos" disabled={editorBusy} onPress={() => beginOrder(group)} />}
                  <Pressable disabled={editorBusy} style={styles.secondary} onPress={() => setTracksDraft(current => ungroupConcert(current, group.id))}><Text style={styles.secondaryText}>Desagrupar</Text></Pressable>
                  <Pressable disabled={editorBusy} style={styles.secondary} onPress={() => removeConcert(group.id)}><Text style={styles.removeMediaText}>Quitar concierto</Text></Pressable>
                </View>
                <Text style={styles.hint}>La carátula del primer movimiento se utiliza como carátula común cuando los demás no tienen una propia.</Text>
              </View> : null}
              {group.tracks.map((track, movementIndex) => {
            const index = group.start + movementIndex;
            const itemName = group.id ? 'Movimiento' : !isClassical ? 'Elemento' : track.kind === 'album' ? 'Playlist' : 'Obra';

            const pendingLyrics = track.lyrics;
            const translation = track.translation === undefined ? originalTrackFor(track)?.translationLrc : track.translation;
            const original = originalTrackFor(track);
            const originalLyrics = !original?.lyricsDisabled && original?.lyricsFileName;
            const lyricsName = pendingLyrics === undefined ? originalLyrics : pendingLyrics?.fileName;
            const activeLyricsEditor = lyricsEditor?.key === track.key ? lyricsEditor : null;
            const artwork = track.artworkUrl.trim();
            const validArtwork = isPlaylistArtwork(artwork);
            const synced = syncEnabled && links.get(artwork);
            const coverColor = !validArtwork || !syncEnabled ? '#64748b' : synced ? '#15803d' : '#b45309';
            const coverLabel = !validArtwork ? 'Sin carátula' : !syncEnabled ? 'Solo en este dispositivo'
              : synced ? 'Sincronizada' : 'Pendiente de sincronización';
            const localArtwork = artwork.startsWith('data:');
            const tab = panel?.key === track.key ? panel.tab : null;
            const toggle = n => setPanel(tab === n ? null : { key: track.key, tab: n });
            return <View key={track.key} style={[styles.trackEditorCard, {borderRadius:0, backgroundColor:'#fff', borderColor:tab == null ? '#dbe3ee' : '#93c5fd'}]}>
              <View style={[styles.trackEditorTop, compactLayout && {flexDirection:"column", alignItems:"stretch"}]}>
                <Pressable accessibilityRole="button" accessibilityState={{expanded:tab === -1}}
                  disabled={editorBusy} onPress={() => toggle(-1)} style={[styles.trackHeading, compactLayout && {flex:0}]}>
                  {validArtwork ? <Image source={{uri:artwork}} style={{width:48,height:48}} resizeMode="contain" />
                    : <Ionicons name="musical-notes-outline" size={30} color="#64748b" />}
                  <View style={{flex:1}}>
                    <Text style={styles.hint}>{itemName} {(group.id ? movementIndex : groupIndex)+1}</Text>
                    <Text numberOfLines={2} style={styles.fieldLabel}>{track.title || track.url || 'Añadir título y enlace'}</Text>
                  </View>
                  <Ionicons name={tab === -1 ? 'chevron-up' : 'chevron-down'} size={18} color="#2563eb" />
                </Pressable>
                <View style={[styles.trackOrderActions, compactLayout && {justifyContent:"flex-end"}]}>

                {tracksDraft.length > 1 ? <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${itemName.toLowerCase()}`} onPress={() => removeDraftTrack(index)} disabled={editorBusy} style={styles.removeButton}><Ionicons name="trash-outline" size={18} color="#dc2626" /></Pressable> : null}
              </View></View>
              <View style={{flexDirection:'row', gap:4, marginBottom:6}}>
                {attachments.map((name,i) => {
                  const present = files[index][i];
                  return <Pressable key={name} accessibilityRole="button" disabled={editorBusy}
                    accessibilityLabel={i === 0 ? coverLabel : name + (present ? ', disponible' : ', añadir')}
                    accessibilityState={{expanded: tab === i}} onPress={() => toggle(i)}
                    style={[styles.fileButton, tab === i && {backgroundColor:'#eff6ff', borderColor:'#2563eb'}]}>
                    <Ionicons name={i === 0 && present && !synced ? 'time-outline' : present ? 'checkmark-circle' : 'add-circle-outline'} size={18} color={i === 0 ? coverColor : present ? '#15803d' : '#64748b'} />
                    <Text style={{fontWeight:'600', color:'#1d4ed8', fontSize:12, textAlign:'center'}}>{name}</Text>
                  </Pressable>;
                })}
              </View>
              {tab === -1 && <>
              {!group.id ? <View style={styles.kindRow}>

                {trackKinds.map(([kind, label]) => (
                  <Pressable key={kind} accessibilityRole="button" accessibilityState={{ selected: track.kind === kind }}
                    disabled={editorBusy} onPress={() => updateDraftTrack(track.key, 'kind', kind)}
                    style={[styles.kindOption, track.kind === kind && styles.collectionCreate]}>
                    <Ionicons name={kind === 'single' ? 'musical-note-outline' : 'albums-outline'} size={17} color={track.kind === kind ? '#fff' : '#475569'} />
                    <Text style={track.kind === kind ? styles.primaryText : styles.secondaryText}>{label}</Text>
                  </Pressable>
                ))}
              </View> : null}
              {isClassical && !group.id && tracksDraft.slice(index, index + 3).length === 3 && tracksDraft.slice(index, index + 3).every(t => t.kind === 'single' && !t.concertId) ? <Pressable disabled={editorBusy} onPress={() => groupThree(index)} style={[styles.secondary, { marginBottom: 8 }]}><Text style={styles.secondaryText}>Agrupar con los dos movimientos siguientes</Text></Pressable> : null}
              <TextInput placeholderTextColor={COLORS.textSoft} value={track.title} onChangeText={value => updateDraftTrack(track.key, 'title', value)} placeholder={group.id ? "Título del movimiento" : isClassical ? "Título de la obra o playlist" : "Título de la canción o álbum"} style={styles.input} maxLength={120} editable={!editorBusy} />
              <TextInput placeholderTextColor={COLORS.textSoft} value={track.url} onChangeText={value => updateDraftTrack(track.key, 'url', value)} placeholder={track.kind === 'album' ? 'https://www.youtube.com/playlist?list=…' : 'https://www.youtube.com/watch?v=…'} style={[styles.input, styles.urlInput]} autoCapitalize="none" autoCorrect={false} keyboardType="url" editable={!editorBusy} />
              </>}
              {tab === 0 && <>
                <View style={styles.mediaSection}>
                  <Text style={[styles.fieldLabel,{color:coverColor}]}>{coverLabel}</Text>
                  {syncEnabled && <ArtworkGallery cloud={cloud} disabled={editorBusy}
                    choose={image => { setUrlKey(null); updateDraftTrack(track.key,'artworkUrl',image); setSyncRevision(n=>n+1); }} />}
                  <Pressable disabled={editorBusy} accessibilityRole="button" style={styles.secondary}
                    onPress={() => setUrlKey(urlKey === track.key ? null : track.key)}>
                    <Text style={styles.secondaryText}>{urlKey === track.key ? 'Ocultar URL' : 'Introducir URL'}</Text>
                  </Pressable>
                  {urlKey === track.key ? <TextInput
                    placeholderTextColor={COLORS.textSoft}
                    accessibilityLabel="URL HTTPS de la carátula"
                    value={localArtwork ? '' : track.artworkUrl}
                    onChangeText={value => updateDraftTrack(track.key, 'artworkUrl', value)}
                    placeholder="https://…/caratula.jpg"
                    style={styles.input}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    editable={!editorBusy}
                  /> : null}
                  {validArtwork ? <CoverPreview uri={artwork} /> : null}
                  {artwork && !validArtwork ? <Text style={styles.coverHint}>Sustituye o quita la carátula dañada.</Text> : null}
                  <View style={styles.mediaActions}>
                    <Pressable accessibilityRole="button" disabled={editorBusy} onPress={() => pickTrackArtwork(track.key)} style={styles.secondary}>
                      <Ionicons name="image-outline" size={17} color="#1d4ed8" />
                      <Text style={styles.secondaryText}>Seleccionar imagen</Text>
                    </Pressable>
                    {artwork ? <Pressable accessibilityRole="button" disabled={editorBusy} onPress={() => updateDraftTrack(track.key, 'artworkUrl', '')} style={styles.secondary}>
                      <Text style={styles.removeMediaText}>Eliminar</Text>
                    </Pressable> : null}
                  </View>
                </View>
              </>}
              {tab === 1 && <LrcPanel label="Letra original" file={lyricsName} disabled={editorBusy}
                editing={!!activeLyricsEditor} text={activeLyricsEditor?.text}
                pick={() => pickTrackLyrics(track.key)} remove={() => clearTrackLyrics(track.key)}
                edit={() => activeLyricsEditor ? setLyricsEditor(null) : openTrackLyrics(track)}
                change={value => changeLyricsText(activeLyricsEditor, value)} />}
              {tab === 2 && <LrcPanel label="Traducción" file={translation?.fileName} disabled={editorBusy}
                editing={track.editingTranslation} text={translation?.text}
                pick={() => pickTrackLyrics(track.key,true)}
                remove={() => { updateDraftTrack(track.key,'translation',null); updateDraftTrack(track.key,'editingTranslation',false); }}
                edit={() => updateDraftTrack(track.key,'editingTranslation',!track.editingTranslation)}
                change={text => updateDraftTrack(track.key,'translation',{fileName:translation?.fileName || 'traduccion.lrc',text})} />}
            </View>;
          })}
              {group.id && group.tracks.length < 100 && tracksDraft.length < 1000 ? <Pressable disabled={editorBusy} onPress={() => addMovement(group.id)} style={styles.addTrackButton}><Ionicons name="add-circle-outline" size={20} color="#2563eb" /><Text style={styles.addTrackText}>Añadir movimiento</Text></Pressable> : null}
            </View>
          )}
          ListFooterComponent={!isClassical && draftGroups.length < elementLimit && tracksDraft.length < 1000 ? <Pressable accessibilityRole="button" onPress={() => addAndReveal(() => setTracksDraft(current => [...current, makeDraft()]))} disabled={editorBusy} style={styles.addTrackButton}><Ionicons name="add-circle-outline" size={20} color="#2563eb" /><Text style={styles.addTrackText}>{isClassical ? 'Añadir obra' : 'Añadir elemento'}</Text></Pressable> : null}
        />
          </>
        )}
        {!orderingTracks && syncEnabled && sources.length > 0 && <Text style={styles.hint}>Al guardar, las carátulas se sincronizan con tu cuenta privada.</Text>}
        {!orderingTracks && <View style={styles.modalActions}><Pressable disabled={editorBusy} onPress={() => setEditorVisible(false)} style={styles.secondary}><Text style={styles.secondaryText}>Cancelar</Text></Pressable><Pressable disabled={editorBusy} onPress={savePlaylist} style={[styles.primary, styles.collectionCreate, editorBusy && styles.disabled]}><Ionicons name="checkmark" size={18} color="#fff" /><Text style={styles.primaryText}>{busy ? 'Guardando…' : 'Guardar cambios'}</Text></Pressable></View>}
      </View></View>
    </Modal>
    <DialogHost />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  collectionEditor: { borderRadius: 0 },
  kindRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  kindCard: { flexGrow: 1, flexBasis: 220, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#bfdbfe', backgroundColor: '#eff6ff', padding: 10 },
  detailsToggle: { marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#f4f7fa', padding: 10 },
  kindOption: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#fff' },
  importDialog: { maxWidth: 520 },
  // Acabado rectangular, específico del diálogo de exportación.
  exportDialog: {
    width: '100%', maxWidth: 480, maxHeight: '90%',
    borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 0,
    backgroundColor: '#fff', overflow: 'hidden',
  },
  exportHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18,
    borderBottomWidth: 1, borderBottomColor: '#e2e8f0',
  },
  exportIcon: {
    width: 42, height: 42, borderRadius: 0, backgroundColor: '#eff6ff',
    borderWidth: 1, borderColor: '#bfdbfe',
    alignItems: 'center', justifyContent: 'center',
  },
  exportHeading: { flex: 1, minWidth: 0 },
  exportTitle: { fontSize: 20, fontWeight: '800', color: '#0f172a' },
  exportSubtitle: { marginTop: 3, fontSize: 13, lineHeight: 18, color: '#64748b' },
  exportBody: { paddingHorizontal: 18, paddingVertical: 18, gap: 8 },
  exportLabel: { fontSize: 13, color: '#334155', fontWeight: '700' },
  exportInputFrame: {
    flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 11,
    minHeight: 46, borderWidth: 1, borderColor: '#94a3b8',
    borderRadius: 0, backgroundColor: '#fff',
  },
  exportInputFocused: { borderWidth: 1, borderColor: '#2563eb', backgroundColor: '#f8fbff' },
  exportInput: {
    flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 9, paddingHorizontal: 0,
    color: '#0f172a', fontSize: 14, borderRadius: 0,
    ...Platform.select({ web: { outlineStyle: 'none' } }),
  },
  exportHint: { fontSize: 12, color: '#64748b', lineHeight: 18 },
  exportError: { fontSize: 12, color: '#b91c1c', lineHeight: 18 },
  exportActions: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end',
    alignItems: 'center', gap: 8, padding: 14, backgroundColor: '#f8fafc',
    borderTopWidth: 1, borderTopColor: '#e2e8f0',
  },
  exportCancel: {
    minHeight: 42, paddingHorizontal: 15, borderRadius: 0,
    borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#fff',
    alignItems: 'center', justifyContent: 'center',
  },
  exportCancelPressed: { backgroundColor: '#f1f5f9' },
  exportCancelText: { color: '#334155', fontWeight: '700', fontSize: 14 },
  exportSubmit: {
    minHeight: 42, paddingHorizontal: 15, borderRadius: 0,
    borderWidth: 1, borderColor: '#2563eb', backgroundColor: '#2563eb',
    flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center',
  },
  exportSubmitPressed: { borderColor: '#1d4ed8', backgroundColor: '#1d4ed8' },
  exportSubmitText: { color: '#fff', fontWeight: '700', fontSize: 14 },

  importOption: { justifyContent: 'flex-start', alignItems: 'flex-start', paddingVertical: 10, gap: 9, marginTop: 8 },
  importReplace: { borderColor: '#fecaca' },
  importReplaceTitle: { color: '#b91c1c', fontWeight: '700' },
  concertEditor: { borderWidth: 1, borderColor: '#93c5fd', backgroundColor: '#eff6ff', padding: 10, marginBottom: 12 },
  classicalDetails: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  classicalField: { flexBasis: 210, flexGrow: 1, minWidth: 0 },
  searchBar: { width: '100%', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#fff' },
  searchBarFocused: { borderColor: '#475569' },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    fontSize: 15,
    color: '#111827',
    ...Platform.select({ web: { outlineStyle: 'none' } }),
  },
  searchIcon: { width: 44, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  reorderActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 6 },
  searchCount: { marginTop: 6, color: '#475569', fontSize: 12, fontWeight: '700', textAlign: 'center' },
  list: { width: '100%', maxWidth: 464, alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 15, gap: 12 },
  classicalList: { maxWidth: 584 },
  searchHelp: { color: '#64748b', fontSize: 12, textAlign: 'center', marginTop: 7 },
  collectionHeader: { minHeight: 60, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fcf8ef', paddingHorizontal: 10 },
  collectionHeaderAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  collectionHeaderTitle: { flexShrink: 1, color: '#172033', fontSize: 18, fontWeight: '800' },
  collectionToolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: 16, backgroundColor: '#fff' },
  collectionHeading: { flexGrow: 1, flexShrink: 1, flexBasis: 240 },
  collectionTitle: { color: '#172033', fontSize: 22, fontWeight: '800' },
  collectionDescription: { color: '#64748b', fontSize: 12, marginTop: 3, maxWidth: 310 },
  mobileToolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#fff' },

  mobileOrderRow: { flexDirection: 'row', alignItems: 'stretch' },
  mobileOrderButtons: { justifyContent: 'center', backgroundColor: '#f8fafc' },
  mobileOrderButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  mobileOrderCard: { flex: 1, minWidth: 0 },
  collectionActionsScroll: { flexBasis: 520, flexGrow: 1, flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  collectionActions: { flexGrow: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  collectionButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1, borderColor: '#bfdbfe', backgroundColor: '#eff6ff', paddingHorizontal: 10 },
  collectionCreate: { borderColor: '#dc2626', backgroundColor: '#dc2626' },
  collectionStatus: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fffbeb', paddingHorizontal: 16, paddingVertical: 8 },
  collectionStatusText: { flex: 1, color: '#92400e', fontSize: 12 },
  cardPicker: { maxHeight: 320, marginVertical: 12 },
  cardChoice: { justifyContent: 'flex-start', marginBottom: 7, paddingVertical: 8 },
  playlistCard: { width: '100%', borderRadius: 0 },
  loadingIndicator: { marginTop: 20 },
  mediaSection: { marginTop: 14 },
  mediaActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mediaFileName: { color: '#475569', marginBottom: 8 },
  coverPreviewRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  trackHeading: { flexDirection:'row', alignItems:'center', flex:1, gap:8, minHeight:48 },
  fileButton: { flex:1, alignItems:'center', justifyContent:'center', minHeight:48, gap:3, borderWidth:1, borderColor:'#e2e8f0' },
  coverPreview: { width:128, height:128 },
  coverDimensions: { color: '#475569', fontSize: 13 },
  coverHint: { color: '#475569', marginBottom: 8, fontSize: 12 },
  lyricsTextInput: {
    minHeight: 160,
    marginTop: 10,
    textAlignVertical: 'top',
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', web: 'monospace' }),
  },
  removeMediaText: { color: '#b91c1c', fontWeight: '700' },
  root: { flex: 1, backgroundColor: '#f2f5fa' }, primary: { minHeight: 42, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, backgroundColor: '#2563eb', borderRadius: 0, paddingHorizontal: 14 }, primaryText: { color: '#fff', fontWeight: '800' }, secondary: { minHeight: 42, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: '#bfdbfe', backgroundColor: '#fff', borderRadius: 0, paddingHorizontal: 12 }, secondaryText: { color: '#1d4ed8', fontWeight: '700' }, disabled: { opacity: .55 }, notice: { marginHorizontal: 12, marginBottom: 8, color: '#166534', backgroundColor: '#f0fdf4', padding: 10, borderRadius: 8, lineHeight: 19 }, error: { marginHorizontal: 12, marginBottom: 8, color: '#991b1b', backgroundColor: '#fef2f2', padding: 10, borderRadius: 8, lineHeight: 19 }, card: { flexDirection: 'row', alignItems: 'center', gap: 4, padding: 12, borderRadius: 13, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e8f0' }, cardText: { flex: 1 }, cardTitle: { color: '#0f172a', fontSize: 15, fontWeight: '800' }, cardMeta: { color: '#64748b', fontSize: 12, marginTop: 4 }, iconButton: { padding: 8 }, empty: { textAlign: 'center', color: '#64748b', lineHeight: 22, padding: 24 }, modalBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#0f172a88', padding: 16 }, modal: { width: '100%', maxWidth: 880, maxHeight: '90%', backgroundColor: '#fff', borderRadius: 18, padding: 20, overflow: 'hidden' }, modalHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, borderBottomWidth: 1, borderBottomColor: '#e2e8f0', paddingBottom: 14, marginBottom: 16 }, modalHeading: { flex: 1 }, modalTitle: { color: '#0f172a', fontSize: 22, fontWeight: '800' }, modalSubtitle: { color: '#64748b', fontSize: 13, lineHeight: 19, marginTop: 4 }, closeButton: { width: 38, height: 38, borderRadius: 0, borderWidth: 1, borderColor: '#e2e8f0', alignItems: 'center', justifyContent: 'center' }, editorScroll: { flexShrink: 1, minHeight: 100 }, editorContent: { paddingBottom: 4 }, playlistTitleSection: { marginBottom: 16 }, fieldLabel: { color: '#334155', fontSize: 14, fontWeight: '800', marginBottom: 7 }, trackSectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }, trackCount: { color: '#64748b', fontSize: 12, fontWeight: '700' }, trackEditorCard: { backgroundColor: '#f8fafc', borderColor: '#e2e8f0', borderWidth: 1, borderRadius: 0, padding: 12, marginBottom: 10 }, trackEditorTop: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }, trackNumberBadge: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#dbeafe', alignItems: 'center', justifyContent: 'center' }, trackNumberText: { color: '#1d4ed8', fontSize: 12, fontWeight: '800' }, trackEditorLabel: { color: '#dc2626', fontSize: 11, fontWeight: '800', flex: 1, letterSpacing: .4 }, trackOrderActions: { flexDirection: 'row', alignItems: 'center', gap: 2 }, orderButton: { width: 32, height: 32, borderRadius: 0, alignItems: 'center', justifyContent: 'center' }, removeButton: { width: 34, height: 32, borderRadius: 0, alignItems: 'center', justifyContent: 'center' }, addTrackButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: '#93c5fd', backgroundColor: '#eff6ff', borderRadius: 0 }, addTrackText: { color: '#1d4ed8', fontWeight: '800' }, input: { minHeight: 44, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#fff', borderRadius: 0, paddingHorizontal: 12, paddingVertical: 9, color: '#0f172a', marginBottom: 9, fontSize: 14 }, urlInput: { marginBottom: 0 }, hint: { color: '#64748b', fontSize: 12, lineHeight: 18 }, modalActions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 14, marginTop: 14 },
});
