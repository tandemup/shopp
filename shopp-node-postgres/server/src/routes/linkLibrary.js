import { createHash, randomUUID } from 'node:crypto';
import { libraryPageQuery, libraryPageResult, applyLibraryPatch } from './linkLibraryQueries.js';
import { Router, json } from 'express';
import { pool } from '../db.js';
import { requireAuth, requireFeature } from '../middleware/auth.js';

export const linkLibraryRouter = Router();
linkLibraryRouter.use(requireAuth, requireFeature('library'));
linkLibraryRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function validDocument(value) {
  return value && Array.isArray(value.links) && Array.isArray(value.folders) &&
    [...value.links, ...value.folders].every(item =>
      item && typeof item === 'object' && !Array.isArray(item));
}

// Small paginated reads; the original snapshot endpoints remain compatible.
linkLibraryRouter.get('/folders', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT EXISTS (SELECT 1 FROM link_libraries WHERE owner_id=$1) AS initialized,
        coalesce((SELECT jsonb_agg(item ORDER BY ordinal) FROM link_library_folders WHERE owner_id=$1), '[]'::jsonb) AS items`,
      [req.auth.user.id]);
    res.json(rows[0]);
  } catch (error) { next(error); }
});

linkLibraryRouter.get('/links', async (req, res, next) => {
  try {
    const { sql, values, page, limit } = libraryPageQuery(req.auth.user.id, req.query);
    const { rows } = await pool.query(sql, values);
    res.json(libraryPageResult(rows[0], page, limit));
  } catch (error) { next(error); }
});

linkLibraryRouter.post('/by-ids', json({ limit: '128kb' }), async (req, res, next) => {
  try {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length > 600 || ids.some(id => typeof id !== 'string' || id.length > 512)) {
      return res.status(400).json({ error: { code: 'invalid_ids', message: 'Identificadores no válidos.' } });
    }
    const { rows } = await pool.query(
      'SELECT item FROM link_library_links WHERE owner_id=$1 AND NOT archived AND link_id=ANY($2::text[]) ORDER BY ordinal',
      [req.auth.user.id, ids]);
    res.json(rows.map(row => row.item));
  } catch (error) { next(error); }
});

linkLibraryRouter.get('/hashtags', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT tag, count(*)::int AS count, jsonb_agg(link_id ORDER BY ordinal, tag_order) AS ids
       FROM (SELECT link_id, ordinal, tag_order,
         lower(regexp_replace(btrim(raw), '^#+', '')) AS tag
         FROM link_library_links
         CROSS JOIN LATERAL jsonb_array_elements_text(
           CASE WHEN jsonb_typeof(item->'hashtags')='array' THEN item->'hashtags' ELSE '[]'::jsonb END
         ) WITH ORDINALITY AS t(raw, tag_order)
         WHERE owner_id=$1 AND NOT archived
       ) AS tags WHERE tag <> '' GROUP BY tag ORDER BY count DESC, tag`, [req.auth.user.id]);
    res.json(rows);
  } catch (error) { next(error); }
});

// Lock the owner's snapshot before changing either representation. This is
// the same lock used by legacy PUT; revision still detects stale old clients.
async function withLibraryWrite(ownerId, operation, initialDocument) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (initialDocument) {
      await client.query(`INSERT INTO link_libraries(owner_id,revision,document)
        VALUES($1,1,$2::jsonb) ON CONFLICT(owner_id) DO NOTHING`, [ownerId, JSON.stringify(initialDocument)]);
    }
    const locked = await client.query('SELECT revision FROM link_libraries WHERE owner_id=$1 FOR UPDATE', [ownerId]);
    if (!locked.rowCount) { await client.query('ROLLBACK'); return null; }
    await client.query("SELECT set_config('shopp.library_direct_write','on',true)");
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

async function writeLink(client, ownerId, ordinal, item, append = false) {
  const now = Date.now();
  const encoded = JSON.stringify(item);
  if (append) {
    await client.query(`UPDATE link_libraries SET document=jsonb_set(
      jsonb_set(document,'{links}',(document->'links') || jsonb_build_array($2::jsonb)),
      '{updatedAt}',to_jsonb($3::bigint)), revision=revision+1, updated_at=NOW() WHERE owner_id=$1`,
      [ownerId, encoded, now]);
    await client.query('INSERT INTO link_library_links(owner_id,ordinal,item) VALUES($1,$2,$3::jsonb)', [ownerId,ordinal,encoded]);
  } else {
    await client.query(`UPDATE link_libraries SET document=jsonb_set(
      jsonb_set(document,ARRAY['links',$2::text],$3::jsonb,false),
      '{updatedAt}',to_jsonb($4::bigint)), revision=revision+1, updated_at=NOW() WHERE owner_id=$1`,
      [ownerId,ordinal,encoded,now]);
    await client.query('UPDATE link_library_links SET item=$3::jsonb WHERE owner_id=$1 AND ordinal=$2', [ownerId,ordinal,encoded]);
  }
}

linkLibraryRouter.patch('/links/:id', json({ limit: '128kb' }), async (req, res, next) => {
  try {
    const ownerId = req.auth.user.id;
    const result = await withLibraryWrite(ownerId, async client => {
      const { rows } = await client.query('SELECT ordinal,item FROM link_library_links WHERE owner_id=$1 AND link_id=$2 ORDER BY ordinal LIMIT 1', [ownerId, req.params.id]);
      if (!rows.length) return null;
      let item;
      try { item = applyLibraryPatch(rows[0].item, req.body ?? {}); }
      catch (error) { error.invalidLibraryPatch = true; throw error; }
      await writeLink(client, ownerId, rows[0].ordinal, item);
      return item;
    });
    if (!result) return res.status(404).json({ error: { code: 'link_missing', message: 'El enlace ya no existe.' } });
    res.json(result);
  } catch (error) {
    if (error.invalidLibraryPatch) return res.status(400).json({ error: { code: 'invalid_patch', message: error.message } });
    next(error);
  }
});

linkLibraryRouter.post('/links', json({ limit: '128kb' }), async (req, res, next) => {
  const { url, customTitle, username, folderId, linkType, initialFolders } = req.body ?? {};
  let parsed;
  try { parsed = new URL(url); } catch {}
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || typeof url !== 'string' || url.length > 32768 ||
    !Array.isArray(initialFolders) || initialFolders.length > 100 || !initialFolders.every(f=>f && typeof f === 'object' && !Array.isArray(f)) ||
    (folderId !== undefined && typeof folderId !== 'string') ||
    (linkType !== undefined && typeof linkType !== 'string')) {
    return res.status(400).json({ error: { code: 'invalid_link', message: 'Enlace no válido.' } });
  }
  const ownerId = req.auth.user.id;
  const title = String(customTitle || '').trim().slice(0,240);
  try {
    const result = await withLibraryWrite(ownerId, async client => {
      const { rows } = await client.query("SELECT ordinal,item FROM link_library_links WHERE owner_id=$1 AND md5(item->>'normalizedUrl')=md5($2) AND item->>'normalizedUrl'=$2 ORDER BY ordinal LIMIT 1", [ownerId,url]);
      const now = Date.now();
      if (rows.length) {
        if (title) await writeLink(client,ownerId,rows[0].ordinal,{...rows[0].item,customTitle:title,updatedAt:now});
        return { linkId: rows[0].item._id, existing: true, normalizedUrl: url };
      }
      const item = { _id: 'link_'+randomUUID(), url, normalizedUrl:url, hostname:parsed.hostname,
        username:String(username || 'Biblioteca').slice(0,40), folderId, linkType:linkType || 'general',
        sourceDomain:parsed.hostname, customTitle:title || undefined, favorite:false,
        status:folderId?'reviewed':'pending', hashtags:[], createdAt:now, updatedAt:now };
      const { rows: positions } = await client.query('SELECT coalesce(max(ordinal)+1,0) AS ordinal FROM link_library_links WHERE owner_id=$1',[ownerId]);
      await writeLink(client,ownerId,positions[0].ordinal,item,true);
      return { linkId:item._id, existing:false, normalizedUrl: url };
    }, { format:'shopp-library-backup', version:1, updatedAt:Date.now(), folders:initialFolders, links:[] });
    res.json(result);
  } catch (error) { next(error); }
});

linkLibraryRouter.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT revision, document FROM link_libraries WHERE owner_id = $1',
      [req.auth.user.id],
    );
    res.json(rows[0] ?? { revision: '0', document: null });
  } catch (error) {
    next(error);
  }
});

linkLibraryRouter.put('/', json({ limit: '24mb' }), async (req, res, next) => {
  const { revision, document, backup } = req.body ?? {};
  if (typeof revision !== 'string' || !/^\d{1,15}$/.test(revision) ||
      !validDocument(document) || (backup != null && !validDocument(backup))) {
    return res.status(400).json({ error: { code: 'invalid_library', message: 'Biblioteca no válida.' } });
  }
  const ownerId = req.auth.user.id;
  try {
    const data = JSON.stringify(document);
    const original = backup == null ? null : JSON.stringify(backup);
    const digest = original && createHash('sha256').update(original).digest('hex');
    const { rows } = await pool.query(
      `WITH written AS (
        INSERT INTO link_libraries (owner_id, revision, document)
        SELECT $1, 1, $3::jsonb WHERE $2::bigint = 0
        ON CONFLICT (owner_id) DO NOTHING
        RETURNING revision
      ), updated AS (
        UPDATE link_libraries SET document = $3::jsonb, revision = revision + 1, updated_at = NOW()
        WHERE owner_id = $1 AND revision = $2::bigint
        RETURNING revision
      ), saved AS (
        SELECT revision FROM written UNION ALL SELECT revision FROM updated
      ), backed_up AS (
        INSERT INTO link_library_imports (owner_id, digest, document)
        SELECT $1, $4, $5::jsonb FROM saved WHERE $4::text IS NOT NULL
        ON CONFLICT (owner_id, digest) DO NOTHING
      )
      SELECT revision FROM saved`,
      [ownerId, revision, data, digest, original],
    );
    if (!rows.length) {
      return res.status(409).json({ error: {
        code: 'library_conflict', message: 'La biblioteca cambió en otro dispositivo. Vuelve a intentarlo.',
      } });
    }
    res.json({ revision: rows[0].revision });
  } catch (error) {
    next(error);
  }
});
