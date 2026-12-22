// Keep the original indices so filtering never changes playback or editing order.
export function queueIndex(groups, headers = {}) {
  let disc = '';
  return groups.map((group, groupIndex) => {
    const rows = group.tracks.map((item, offset) => {
      const index = group.start + offset;
      if (headers?.[index] !== undefined) disc = headers[index]?.title || "";
      return { item, index, groupIndex, disc };
    });
    const text = [group.title, ...rows.map(r => [r.item.title,r.disc,headers[r.index]?.subtitle].join(' '))].join(' ');
    return {group,groupIndex,rows,text:fold(text)};
  });
}
function fold(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
}
export function filterQueue(entries, query, disc) {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  return entries.filter(entry => (!disc || entry.rows.some(row=>row.disc===disc)) &&
    tokens.every(token=>entry.text.includes(token)));
}
