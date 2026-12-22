import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = path => readFileSync(new URL('../src/'+path,import.meta.url),'utf8');

test('El router de tarjetas públicas se registra antes del JSON general y del 404',()=>{
 const app=read('app.js');
 assert.match(app,/^import \{ publicMusicCardsRouter \} from '.\/routes\/publicMusicCards.js';/m);
 const mount=app.indexOf("app.use('/api/v1/public-music-cards', publicMusicCardsRouter)");
 assert.ok(mount>=0 && mount<app.indexOf("app.use(express.json(") && mount<app.indexOf('Ruta no encontrada'));
 const routes=read('routes/publicMusicCards.js');
 for(const path of ['/status/limits','/mine/:collection','/:id','/:collection','/manual/:collection/:target'])
   assert.ok(routes.includes("'"+path+"'"),path);
 assert.match(routes,/json\(\{limit:maxBytes\}\)/);
});
