// A concert is a logical element made of consecutive video tracks. Keeping the
// individual tracks is intentional: existing LRC, QR, and local repositories
// can continue to address the same videos without migrating stored data.
export function concertGroups(tracks = []) {
  const groups = [];
  for (const [index, track] of tracks.entries()) {
    const id = track.kind === 'single' && track.concertId ? track.concertId : null;
    const previous = groups[groups.length - 1];
    if (id && previous?.id === id) previous.tracks.push(track);
    else groups.push({ id, key: track.key ?? index, title: id ? track.concertTitle : track.title, start: index, tracks: [track] });
  }
  return groups;
}

export function moveConcertGroup(tracks, from, to) {
  const groups = concertGroups(tracks);
  if (from === to || from < 0 || to < 0 || from >= groups.length || to >= groups.length) return tracks;
  const [group] = groups.splice(from, 1);
  groups.splice(to, 0, group);
  return groups.flatMap(group => group.tracks);
}

export function groupExistingMovements(tracks, start, count, id, title) {
  const selection = tracks.slice(start, start + count);
  if (count < 2 || selection.length !== count || selection.some(t => t.kind !== 'single' || t.concertId)) return tracks;
  return tracks.map((track, i) => i >= start && i < start + count
    ? { ...track, concertId: id, concertTitle: title } : track);
}

export function ungroupConcert(tracks, id) {
  return tracks.map(track => {
    if (track.concertId !== id) return track;
    const { concertId, concertTitle, ...rest } = track;
    return rest;
  });
}

// Automatic playback traverses the movements first, even with Repeat 1 or
// Shuffle. Repeat 1 repeats the whole concert, not a single movement.
export function nextConcertIndex(tracks, index, { repeat, autoNext, shuffle, random = Math.random } = {}) {
  const groups = concertGroups(tracks);
  const position = groups.findIndex(g => index >= g.start && index < g.start + g.tracks.length);
  if (position < 0) return null;
  const group = groups[position];
  if (group.id && index < group.start + group.tracks.length - 1) return index + 1;
  if (repeat) return group.start;
  if (!autoNext || groups.length < 2) return null;
  if (shuffle) {
    const alternatives = groups.filter((_, i) => i !== position);
    return alternatives[Math.floor(random() * alternatives.length)].start;
  }
  return groups[(position + 1) % groups.length].start;
}
