export function libraryPageQuery(ownerId, options = {}) {
  const values = [ownerId];
  const bind = value => { values.push(value); return '$' + values.length; };
  const enabled = value => value === true || value === 'true';
  const limit = Math.min(600, Math.max(1, Math.trunc(Number(options.limit) || 80)));
  const page = Math.min(1_000_000, Math.max(0, Math.trunc(Number(options.page) || 0)));
  const where = ['owner_id = $1', 'NOT archived'];
  if (typeof options.folderId === 'string' && options.folderId) where.push('folder_id = ' + bind(options.folderId));
  if (enabled(options.onlyFavorites)) where.push('favorite');
  if (enabled(options.onlyUnclassified)) where.push("coalesce(folder_id, '') = ''");
  if (enabled(options.excludeNewsSources)) where.push("coalesce(link_type, '') NOT IN ('newsSource', 'bookStore')");
  if (['newsArticle', 'bookLink'].includes(options.linkType)) {
    where.push("coalesce(link_type, 'general') IN ('general', " + bind(options.linkType) + ')');
  } else if (typeof options.linkType === 'string' && options.linkType) {
    where.push('link_type = ' + bind(options.linkType));
  }
  if (typeof options.search === 'string' && options.search) {
    const term = bind(options.search.slice(0, 1000));
    where.push(`(strpos(library_text(item->>'url'), library_text(${term})) > 0
      OR strpos(library_text(item->>'hostname'), library_text(${term})) > 0
      OR strpos(library_text(item->>'customTitle'), library_text(${term})) > 0
      OR strpos(library_text(item->>'notes'), library_text(${term})) > 0
      OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(item->'hashtags') = 'array' THEN item->'hashtags' ELSE '[]'::jsonb END
      ) AS tag(value) WHERE strpos(library_text(tag.value), library_text(${term})) > 0))`);
  }
  const sort = String(options.newsSort || '');
  const column = sort.startsWith('created') ? 'created_at' : 'published_at';
  const direction = sort.endsWith('Asc') ? 'ASC' : 'DESC';
  const order = column + ' ' + direction + ', ordinal ASC';
  const sql = `WITH filtered AS NOT MATERIALIZED (
    SELECT item, ordinal, created_at, published_at FROM link_library_links WHERE ${where.join(' AND ')}
  ), paged AS (
    SELECT * FROM filtered ORDER BY ${order} LIMIT ${bind(limit)} OFFSET ${bind(page * limit)}
  ) SELECT (SELECT count(*)::int FROM filtered) AS total,
    coalesce((SELECT jsonb_agg(item ORDER BY ${order}) FROM paged), '[]'::jsonb) AS items`;
  return { sql, values, page, limit };
}

export function libraryPageResult(row, page, limit) {
  const total = Number(row.total);
  const isDone = (page + 1) * limit >= total;
  return { items: row.items, page, pageSize: limit, total,
    totalPages: Math.max(1, Math.ceil(total / limit)), isDone,
    continueCursor: isDone ? null : String(page + 1) };
}

const patchFields = new Set(['notes','hashtags','customTitle','publishedAt','previewImageUrl',
  'url','normalizedUrl','hostname','sourceDomain','folderId','status']);
export function applyLibraryPatch(item, body = {}, now = Date.now()) {
  const next = { ...item };
  for (const key of Array.isArray(body.unset) ? body.unset : []) {
    if (patchFields.has(key)) delete next[key];
  }
  if (body.patch && typeof body.patch === 'object' && !Array.isArray(body.patch)) {
    for (const [key, value] of Object.entries(body.patch)) {
      if (!patchFields.has(key)) continue;
      if (key === 'hashtags') {
        if (!Array.isArray(value) || value.length > 20 || value.some(v => typeof v !== 'string' || v.length > 1000)) throw new Error('Hashtags no válidos.');
      } else if (key === 'publishedAt') {
        if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) throw new Error('Fecha no válida.');
      } else if (value !== null && (typeof value !== 'string' || value.length > 32768)) throw new Error('Metadatos no válidos.');
      if (['url','normalizedUrl','previewImageUrl'].includes(key) && value) {
        let url; try { url = new URL(value); } catch { throw new Error('URL no válida.'); }
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('URL no válida.');
      }
      if (key === 'status' && !['pending','reviewed','archived'].includes(value)) throw new Error('Estado no válido.');
      next[key] = value;
    }
  }
  if (body.toggleFavorite === true) next.favorite = !item.favorite;
  next.updatedAt = now;
  return next;
}
