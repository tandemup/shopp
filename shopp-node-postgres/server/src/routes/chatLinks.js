import { createHash } from 'node:crypto';

function canonicalLink(raw) {
  const clean = raw.replace(/[.,;:!?…»”]+$/u, '').replace(/\)$/, end =>
    (raw.match(/\)/g) || []).length > (raw.match(/\(/g) || []).length ? '' : end);
  let url;
  try { url = new URL(/^www\./i.test(clean) ? 'https://' + clean : clean); }
  catch { return null; }

  const host = url.hostname.replace(/^www\./, '');
  if (['youtu.be', 'youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com'].includes(host)) {
    const list = url.searchParams.get('list');
    if (/^[A-Za-z0-9_-]{10,}$/.test(list || '')) return 'playlist:' + list;
    const video = host === 'youtu.be' ? url.pathname.split('/')[1]
      : url.pathname === '/watch' ? url.searchParams.get('v')
      : /^\/(?:shorts|embed|live)\/([^/]+)/.exec(url.pathname)?.[1];
    if (/^[\w-]{11}$/.test(video || '')) return 'video:' + video;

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

export function playlistKey({ text, details, shared_playlist: shared }) {
  let tracks = details?.customYouTubePlaylist?.tracks;
  if (shared) {
    try { tracks = JSON.parse(shared.payload).tracks; }
    catch { return null; }
  }
  if (Array.isArray(tracks) && tracks.length) {
    const ids = tracks.map(t => t?.kind === 'album'
      ? t.playlistId && 'playlist:' + t.playlistId
      : t?.videoId && 'video:' + t.videoId);
    if (!ids.every(Boolean)) return null;
    if (ids.length === 1 && ids[0].startsWith('playlist:')) return ids[0];
    return 'tracks:' + createHash('sha256').update(JSON.stringify(ids)).digest('hex');
  }
  const links = linkKeys(text);
  return links.length === 1 && links[0].startsWith('playlist:') ? links[0] : null;
}

export async function playlistExists(client, room, key, excludeId = null) {
  if (!key) return false;
  await client.query("SELECT pg_advisory_xact_lock(hashtext('shopp-chat-links'),hashtext($1))", [room]);
  const result = await client.query(
    "SELECT 1 FROM chat_messages WHERE room=$1 AND playlist_key=$2 AND status='visible' " +
    "AND (expires_at IS NULL OR expires_at > statement_timestamp()) " +
    "AND id IS DISTINCT FROM $3::bigint LIMIT 1", [room, key, excludeId]);
  return result.rowCount > 0;
}

// Keep the earliest active copy across all pages, without deleting any message.
export const firstPlaylist = `(m.playlist_key IS NULL OR NOT EXISTS (
  SELECT 1 FROM chat_messages earlier
  WHERE earlier.room=m.room AND earlier.playlist_key=m.playlist_key
    AND earlier.status='visible' AND (earlier.expires_at IS NULL OR earlier.expires_at>NOW())
    AND (m.status='hidden' OR earlier.id<m.id)
) AND (m.status='visible' OR NOT EXISTS (
  SELECT 1 FROM chat_messages h WHERE h.room=m.room AND h.playlist_key=m.playlist_key
    AND h.status='hidden' AND h.id<m.id AND (h.expires_at IS NULL OR h.expires_at>NOW())
)))`;

export async function backfillPlaylists(client) {
  let after = '0';
  for (;;) {
    const { rows } = await client.query(
      `SELECT id, text, details, shared_playlist FROM chat_messages
       WHERE id>$1 AND (expires_at IS NULL OR expires_at>NOW())
       AND (shared_playlist IS NOT NULL OR details ? 'customYouTubePlaylist' OR text ILIKE '%list=%')
       ORDER BY id LIMIT 50 FOR UPDATE`, [after]);
    if (!rows.length) return;
    for (const row of rows) {
      const key = playlistKey(row);
      if (key) await client.query('UPDATE chat_messages SET playlist_key=$1 WHERE id=$2', [key,row.id]);
      after = row.id;
    }
  }
}
