const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0,limit) : '';
export function publicCard(input) {
  const fail = message => { throw new Error(message); };
  if (!/^[a-f0-9]{64}$/.test(input?.key || '') || typeof input.key !== 'string')
    fail('Identificador de edición incorrecto.');
  if (!Array.isArray(input.tracks) || !input.tracks.length || input.tracks.length > 200)
    fail('Cada tarjeta admite de 1 a 200 pistas.');
  const tracks = input.tracks.map(track => {
    const video = typeof track?.videoId === 'string' && /^[\w-]{11}$/.test(track.videoId);
    const list = typeof track?.playlistId === 'string' && /^[\w-]{10,120}$/.test(track.playlistId);
    if (!video && !list) fail('Enlace de vídeo o lista incorrecto.');
    const lyrics = track.lyrics ?? '';
    if (typeof lyrics !== 'string' || lyrics.length > 90000 || lyrics.includes('\0'))
      fail('Cada letra debe ser texto de hasta 90000 caracteres.');
    return { ...(video ? {videoId:track.videoId} : {playlistId:track.playlistId}),
      title:text(track.title,120), author:text(track.author,100), lyrics };
  });
  const coverUrl = input.coverUrl ?? '';
  if (typeof coverUrl !== 'string' || coverUrl.length > 2800000 ||
      (coverUrl && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(coverUrl)))
    fail('Usa una carátula PNG, JPEG o WebP de hasta 2 MB.');
  return {key:input.key, payload:{title:text(input.title,120),author:text(input.author,100),coverUrl,tracks}};
}
