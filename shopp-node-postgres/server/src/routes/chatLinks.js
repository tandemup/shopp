function canonicalLink(raw) {
  const clean = raw.replace(/[.,;:!?…»”]+$/u, '').replace(/\)$/, end =>
    (raw.match(/\)/g) || []).length > (raw.match(/\(/g) || []).length ? '' : end);
  let url;
  try { url = new URL(/^www\./i.test(clean) ? 'https://' + clean : clean); }
  catch { return null; }

  const host = url.hostname.replace(/^www\./, '');
  if (['youtu.be', 'youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com'].includes(host)) {
    const video = host === 'youtu.be' ? url.pathname.split('/')[1]
      : url.pathname === '/watch' ? url.searchParams.get('v')
      : /^\/(?:shorts|embed|live)\/([^/]+)/.exec(url.pathname)?.[1];
    if (/^[\w-]{11}$/.test(video || '')) return 'video:' + video;
    const list = url.searchParams.get('list');
    if (url.pathname === '/playlist' && list) return 'playlist:' + list;
  }
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.*|fbclid|gclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

export function linkKeys(text) {
  return (String(text).match(/\b(?:https?:\/\/|www\.)[^\s<>"«»]+/gi) || [])
    .map(canonicalLink).filter(Boolean);
}

// Called inside the same transaction as the INSERT. The second sender
// waits for the first commit before reading the active messages.
export async function duplicateLink(client, room, text) {
  const keys = linkKeys(text);
  if (!keys.length) return null;
  const incoming = new Set(keys);
  if (incoming.size !== keys.length) return 'El mensaje contiene el mismo enlace varias veces.';
  await client.query("SELECT pg_advisory_xact_lock(hashtext('shopp-chat-links'),hashtext($1))", [room]);
  const { rows } = await client.query(
    "SELECT text FROM chat_messages WHERE room = $1 AND status = 'visible' " +
    "AND (expires_at IS NULL OR expires_at > statement_timestamp()) " +
    "AND (text ILIKE '%http%' OR text ILIKE '%www.%')", [room]);
  return rows.some(row => linkKeys(row.text).some(key => incoming.has(key)))
    ? 'Este enlace ya se ha compartido en esta sala.' : null;
}
