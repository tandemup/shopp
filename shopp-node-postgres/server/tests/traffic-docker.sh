#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
docker compose exec -T api node --input-type=module <<'JS'
import {pool} from './src/db.js';
import {config} from './src/config.js';
import assert from 'node:assert/strict';
async function count(){
  const {rows}=await pool.query("SELECT coalesce(sum(requests),0) AS n FROM api_traffic_daily WHERE account='' AND service='admin'");
  return Number(rows[0].n);
}
try {
  const base='http://127.0.0.1:'+config.port+'/api/v1/admin/';
  const before=await count();
  for(const path of ['dashboard/traffic','users']){
    const response=await fetch(base+path);
    await response.text();
    assert.equal(response.status,401,'Se esperaba 401 sin sesión en '+path);
  }
  for(let i=0;i<12 && await count()<=before;i++) await new Promise(resolve=>setTimeout(resolve,1000));
  assert.ok(await count()>before,'No se registró la petición. Revisa docker compose logs api');
  console.log('OK. API protegida y tráfico anónimo registrado en PostgreSQL.');
} finally {await pool.end();}
JS
