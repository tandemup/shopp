// The private source is hashed locally, never placed in the QR.
async function sourceKey(source) {
  const bytes = new TextEncoder().encode(JSON.stringify(source));
  const result = await globalThis.crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(result),v=>v.toString(16).padStart(2,'0')).join('');
}

async function coverForCard(uri) {
  if (!uri || /^https:\/\/i\.ytimg\.com\//.test(uri)) return '';
  if (!/^(data:image\/(png|jpeg|webp);base64,|blob:)/i.test(uri))
    throw new Error('Selecciona una carátula local o desmarca la opción de incluirla.');
  const image = new Image();
  image.src = uri;
  await image.decode();
  const canvas = document.createElement('canvas');
  // Mantener la resolución original siempre que quepa en el presupuesto por ficha.
  for (const [side,quality] of [[512,0.88],[512,0.8],[448,0.78],[384,0.74],[320,0.7]]) {
    const scale = Math.min(1,side/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width = Math.max(1,Math.round(scale*image.naturalWidth));
    canvas.height = Math.max(1,Math.round(scale*image.naturalHeight));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    const data = canvas.toDataURL('image/jpeg',quality);
    if (data.startsWith('data:image/jpeg;base64,') && data.length <= 384*1024) return data;
  }
  throw new Error('No se pudo preparar la carátula. Prueba con otra imagen.');
}

export async function preparePublicCards({entries,tracks,playlistId,mode,includeLyrics,includeCover,
  overrides,getLocalLyrics,videoIdFromTrack,youtubePlaylistIdFromTrack}) {
  if (!globalThis.crypto?.subtle || !playlistId) throw new Error('Guarda la playlist y abre Shopp por HTTPS o localhost.');
  if (!entries.length || entries.length>20) throw new Error('Selecciona entre 1 y 20 tarjetas.');
  const cards = [];
  for (const entry of entries) {
    const indices = entry.trackIndices || tracks.map((_,i)=>i);
    if (!indices.length || indices.length > 200) throw new Error("Cada tarjeta admite de 1 a 200 pistas.");
    const selected = [];
    for (const i of indices) {
      const t = tracks[i];
      if (!t) throw new Error('Hay una pista que ya no existe.');
      const list = youtubePlaylistIdFromTrack(t);
      const videoId = t.kind === 'album' && list ? '' : videoIdFromTrack(t);
      let lyrics = '';
      if (includeLyrics) {
        if (overrides[i]?.text) lyrics = overrides[i].text;
        else if (!t.lyricsDisabled)
          lyrics = (await getLocalLyrics(t))?.text || t.lyricsBackup?.text || '';
      }
      selected.push({...(videoId ? {videoId} : {playlistId:list}),
        title:indices.length===1 ? entry.title : t.title || 'Pista '+(i+1),
        author:indices.length===1 ? entry.author : t.author || t.artist || entry.author,
        lyrics});
    }
    const identity = t => t.videoId || t.playlistId;
    const source = mode === 'playlist' ? ['all'] : ['selection',...selected.map(identity)];
    const key = await sourceKey([playlistId,...source]);
    cards.push({key,title:entry.title,author:entry.author,tracks:selected,
      coverUrl:includeCover ? await coverForCard(entry.cover) : ''});
  }
  if (new Set(cards.map(c=>c.key)).size !== cards.length)
    throw new Error('Hay selecciones idénticas. Publica una y elige el número de copias al imprimir.');
  return cards;
}
