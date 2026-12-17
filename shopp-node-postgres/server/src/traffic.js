const services = new Set('auth admin shopping products scans stores store-offers product-reviews realtime chat music-playlists classical-playlists link-library'.split(' '));
const upsert = `
INSERT INTO api_traffic_daily AS t (day,account,service,requests,received,sent,errors)
SELECT day, account, service, requests, received, sent, errors
FROM jsonb_to_recordset($1::jsonb) AS x(day date,account text,service text,requests bigint,received bigint,sent bigint,errors bigint)
ORDER BY day, account, service
ON CONFLICT(day,account,service) DO UPDATE SET
requests=t.requests+excluded.requests, received=t.received+excluded.received,
sent=t.sent+excluded.sent, errors=t.errors+excluded.errors`;

function bytes(chunk, enc) {
  return typeof chunk === 'string' ? Buffer.byteLength(chunk, typeof enc === 'string' ? enc : 'utf8') : chunk?.byteLength || 0;
}

export function createTraffic(pool) {
  const pending = new Map();
  let active;
  function add(row) {
    const key = JSON.stringify([row.day,row.account,row.service]);
    const old = pending.get(key);
    if (old) {
      for (const k of ['requests','received','sent','errors']) old[k] += row[k];
    } else if (pending.size < 10000) pending.set(key,row);
  }
  function measure(req,res,next) {
    const segment = req.path.split('/')[3];
    if (req.method === 'OPTIONS' || req.path.startsWith('/api/v1/admin/dashboard')) return next();
    const service = services.has(segment) ? segment : 'other';
    let received=0, sent=0, done=false;
    // Observe incoming buffers without switching the request to flowing mode.
    const push = req.push;
    req.push = function(chunk,enc) {
      received += bytes(chunk,enc);
      return push.apply(this,arguments);
    };
    for (const method of ['write','end']) {
      const original=res[method];
      res[method]=function(chunk,enc) {
        if (req.method !== 'HEAD' && ![204,304].includes(res.statusCode)) sent+=bytes(chunk,enc);
        return original.apply(this,arguments);
      };
    }
    function finish() {
      if (done) return;
      done=true;
      add({day:new Date().toISOString().slice(0,10),account:req.auth?.user?.id || '',service,
        requests:1,received,sent,errors:Number(res.statusCode>=400 || !res.writableFinished)});
    }
    res.once('finish',finish);
    res.once('close',finish);
    next();
  }
  async function flush() {
    if (active) await active;
    if (active) return active;
    if (!pending.size) return;
    const batch = [...pending.values()];
    pending.clear();
    active = Promise.resolve().then(()=>pool.query(upsert,[JSON.stringify(batch)]))
      .catch(error=>{batch.forEach(add); throw error;})
      .finally(()=>{active=undefined;});
    return active;
  }
  return {measure,flush};
}
