export const publicCardId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function queueIds(value) {
  const ids = (value || '').split('.');
  return ids.length <= 20 && ids.every(id => /^[\w-]{11}$/.test(id)) ? ids : [];
}

// Rebuild a local route. Never navigate to an arbitrary scanned URL.
export function musicRoute(input, origin) {
  try {
    const u = new URL(input.trim());
    if (u.username || u.password || !['https:', 'http:'].includes(u.protocol)) return '';
    const q = u.searchParams;
    const out = new URL('/', origin);
    const p = out.searchParams;
    p.set('shoppCard', '1');
    let video, list;
    if ([origin, 'https://ramworks.netlify.app'].includes(u.origin) &&
        (u.pathname === '/music-card.html' || (u.pathname === '/' && q.get('shoppCard') === '1'))) {
      if (q.has('pg')) {
        if (!publicCardId.test(q.get('pg'))) return '';
        p.set('pg',q.get('pg'));
        if (u.origin === 'https://ramworks.netlify.app') p.set('published','1');
      } else if (/^card-[a-z0-9-]{12,70}$/.test(q.get('card') || '')) p.set('card', q.get('card'));
      else if (/^[a-z0-9][a-z0-9-]{5,63}$/.test(q.get('p') || '')) {
        p.set('p', q.get('p'));
        if (/^\d{1,3}$/.test(q.get('song') || '')) p.set('song', q.get('song'));
      } else if (queueIds(q.get('videos')).length) p.set('videos', q.get('videos'));
      else { video = q.get('v'); list = q.get('ytpl'); }
      for (const key of ['t','a']) if (q.get(key)) p.set(key, q.get(key).slice(0,100));
    } else if (u.hostname === 'youtu.be') video = u.pathname.slice(1);
    else if (/^(?:(?:www|music|m)\.)?youtube\.com$/.test(u.hostname)) {
      if (u.pathname === '/watch') video = q.get('v');
      else if (u.pathname === '/playlist') list = q.get('list');
      else video = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})\/?$/)?.[1];
    }
    if (/^[\w-]{11}$/.test(video || '')) p.set('v', video);
    else if (/^[\w-]{10,120}$/.test(list || '')) p.set('ytpl', list);
    else if (!p.has('pg') && !p.has('card') && !p.has('p') && !p.has('videos')) return '';
    return out.href;
  } catch { return ''; }
}
