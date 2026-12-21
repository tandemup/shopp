import {randomUUID,randomBytes} from 'node:crypto';
import {Router, json} from 'express';
import {pool} from '../db.js';
import {requireAuth, requireFeature} from '../middleware/auth.js';
import {publicCard} from '../publicCardData.js';

export const publicMusicCardsRouter = Router();
const router = publicMusicCardsRouter;
const maxBytes = 12 * 1024 * 1024;
router.get('/status/limits', (_req,res) => res.set('Cache-Control','no-store').json({maxBytes}));
const bad = (res,message) => res.status(400).json({error:{code:'invalid_card',message}});
router.use((_req,res,next) => { res.set('Cache-Control','no-store'); next(); });
router.get('/mine/:collection',requireAuth,async (req,res) => {
  const result = await pool.query(
    `SELECT id,payload->>'title' AS title,updated_at FROM public_music_cards
     WHERE owner_id=$1 AND collection=$2 ORDER BY updated_at DESC`,
    [req.auth.user.id,req.params.collection]);
  res.json({cards:result.rows});
});
router.get('/:id', async (req,res) => {
  const missing = () => res.status(404).json({error:{code:'missing_card',message:'Tarjeta retirada o inexistente.'}});
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(req.params.id)) return missing();
  const result = await pool.query('SELECT id,payload FROM public_music_cards WHERE id=$1',[req.params.id]);
  if (!result.rowCount) return missing();
  const {id,payload} = result.rows[0];
  res.json({id,...payload});
});

const permissions = new Map([
  ['playlist',requireFeature('musicPlaylist')],
  ['classical',requireFeature('classicalMusic',{defaultEnabled:true})],
]);
router.post(['/:collection','/manual/:collection/:target'],requireAuth,(req,res,next) => {
  const check = permissions.get(req.params.collection);
  return check ? check(req,res,next) : bad(res,'Colección incorrecta.');
},json({limit:maxBytes}),async (req,res) => {
  const {cards} = req.body || {};
  if (!Array.isArray(cards) || !cards.length || cards.length > 20) return bad(res,'Selecciona de 1 a 20 tarjetas.');
  let entries;
  try { entries = cards.map(publicCard); } catch (error) { return bad(res,error.message); }
  if (new Set(entries.map(c=>c.key)).size !== entries.length) return bad(res,'Hay tarjetas duplicadas.');
  const client = await pool.connect();
  const ids = [];
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[req.auth.user.id]);
    for (const {key,payload} of entries) {
      const target = req.params.target;
      if (target && target !== 'new') {
        if (entries.length !== 1 || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(target)) {
          await client.query('ROLLBACK');
          return bad(res,'Selecciona una sola tarjeta válida.');
        }
        const updated = await client.query(
          `UPDATE public_music_cards SET payload=$1::jsonb,updated_at=now()
           WHERE id=$2 AND owner_id=$3 AND collection=$4 RETURNING id`,
          [JSON.stringify(payload),target,req.auth.user.id,req.params.collection]);
        if (!updated.rowCount) {
          await client.query('ROLLBACK');
          return bad(res,'La ficha ya no está disponible en esta cuenta.');
        }
        ids.push(updated.rows[0].id);
        continue;
      }
      if (target === 'new') {
        const id = randomUUID();
        await client.query(
          `INSERT INTO public_music_cards (id,owner_id,collection,source_key,payload)
           VALUES ($1,$2,$3,$4,$5::jsonb)`,
          [id,req.auth.user.id,req.params.collection,randomBytes(32).toString('hex'),JSON.stringify(payload)]);
        ids.push(id);
        continue;
      }
      const result = await client.query(
        `INSERT INTO public_music_cards (id,owner_id,collection,source_key,payload)
         VALUES ($1,$2,$3,$4,$5::jsonb)
         ON CONFLICT (owner_id,collection,source_key) DO UPDATE SET
         payload=EXCLUDED.payload,updated_at=now() RETURNING id`,
        [randomUUID(),req.auth.user.id,req.params.collection,key,JSON.stringify(payload)]);
      ids.push(result.rows[0].id);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
  res.json({ids});
});
router.delete('/:id',requireAuth,async (req,res) => {
  const result = await pool.query('DELETE FROM public_music_cards WHERE id::text=$1 AND owner_id=$2',
    [req.params.id,req.auth.user.id]);
  if (!result.rowCount) return res.status(404).json({error:{code:'missing_card',message:'Tarjeta no encontrada.'}});
  res.sendStatus(204);
});
