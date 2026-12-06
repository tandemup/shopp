import { createHash } from 'node:crypto';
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
