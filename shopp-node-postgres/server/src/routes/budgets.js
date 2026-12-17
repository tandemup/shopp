import { Router } from 'express';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

export const budgetsRouter = Router();
budgetsRouter.use(requireAuth);
budgetsRouter.param('currency', (req, res, next, currency) => {
  res.set('Cache-Control', 'private, no-store');
  if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({error:'invalid_currency'});
  next();
});

const fields = 'cents::float8 AS cents, version';
async function current(key) {
  const { rows } = await pool.query(
    'SELECT ' + fields + ' FROM shopping_monthly_budgets WHERE owner_id=$1 AND currency=$2', key);
  return rows[0] ?? { cents: null, version: 0 };
}

budgetsRouter.get('/:currency', async (req, res) => {
  res.json(await current([req.auth.user.id, req.params.currency]));
});

budgetsRouter.put('/:currency', async (req, res) => {
  const { version, cents } = req.body ?? {};
  if (!Number.isSafeInteger(version) || version < 0 || version >= 2147483647 ||
      (cents !== null && (!Number.isSafeInteger(cents) || cents <= 0))) {
    return res.status(400).json({error:'invalid_budget'});
  }
  const key = [req.auth.user.id, req.params.currency];
  // Null retains the version after removal, so stale clients cannot undo it.
  const result = version === 0
    ? await pool.query('INSERT INTO shopping_monthly_budgets(owner_id,currency,cents) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING ' + fields, [...key,cents])
    : await pool.query('UPDATE shopping_monthly_budgets SET cents=$3,version=version+1,updated_at=now() WHERE owner_id=$1 AND currency=$2 AND version=$4 RETURNING ' + fields, [...key,cents,version]);
  if (result.rowCount) return res.json(result.rows[0]);
  const remote = await current(key);
  if (remote.cents === cents) return res.json(remote);
  res.status(409).json({error:{code:'budget_conflict',message:'El presupuesto ha cambiado.',details:remote}});
});
