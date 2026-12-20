// Ejecutar solo con una API de pruebas local. Crea y retira una tarjeta ficticia.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
const base='http://localhost:3001/api/v1/public-music-cards/';
const token=process.env.SHOPP_TEST_TOKEN;
if (!token) throw new Error('Falta SHOPP_TEST_TOKEN de una sesión local con permiso de Música.');
const card={key:randomBytes(32).toString('hex'),title:'Prueba QR',author:'Shopp',tracks:[
 {title:'Prueba',videoId:'abcdefghijk',lyrics:'[00:02]Prueba'}]};
const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
const request=(path,options={})=>fetch(base+path,{...options,redirect:'error'});
const post=async()=>{
 const response=await request('playlist',{headers,method:'POST',body:JSON.stringify({cards:[card]})});
 assert.equal(response.status,200);
 return (await response.json()).ids[0];
};
const ids=new Set();
try {
 assert.equal((await request('playlist',{method:'POST'})).status,401);
 const id=await post();
 ids.add(id);
 const first=await (await request(id)).json();
 assert.equal(first.tracks[0].lyrics,card.tracks[0].lyrics);
 assert.equal(first.owner_id,undefined);
 assert.equal(first.key,undefined);
 card.title='Actualizada';
 const next=await post();
 ids.add(next);
 assert.equal(next,id);
 assert.equal((await (await request(id)).json()).title,card.title);
 assert.equal((await request(id,{method:'DELETE'})).status,401);
} finally {
 for(const id of ids) {
   assert.equal((await request(id,{method:'DELETE',headers})).status,204);
   assert.equal((await request(id)).status,404);
 }
}
console.log('OK. Lectura, actualización y retirada comprobadas.');
