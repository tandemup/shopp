import test from 'node:test';
import assert from 'node:assert/strict';
import { linkKeys, duplicateLink } from './src/routes/chatLinks.js';

test('Distintas formas del mismo vídeo', () => {
  for (const path of ['youtu.be/abcd1234567?si=1','www.youtube.com/watch?v=abcd1234567&t=15','youtube.com/shorts/abcd1234567']) {
    assert.deepEqual(linkKeys('Mira https://' + path), ['video:abcd1234567']);
  }
});
test('Seguimiento y orden de parámetros', () => {
  assert.deepEqual(linkKeys('www.ejemplo.es/?a=2&b=3'), linkKeys('https://WWW.EJEMPLO.ES/?b=3&utm_source=x&a=2.'));
  assert.notDeepEqual(linkKeys('https://example.org/?id=2'),linkKeys('https://example.org/?id=3'));
});
test('Sin consultas para texto o repetición interna', async () => {
  assert.equal(await duplicateLink(null,'a','hola'),null);
  assert.ok(await duplicateLink(null,'a','https://a.es https://a.es/'));
});
test('Bloqueo previo y búsqueda limitada a la sala activa', async () => {
  const calls=[];
  const client={async query(sql,params){
    calls.push(sql);
    assert.deepEqual(params,['chat']);
    return {rows:[{text:'Mira https://a.es'}]};
  }};
  assert.ok(await duplicateLink(client,'chat','https://b.es y https://a.es?utm_medium=x'));
  assert.match(calls[0],/pg_advisory_xact_lock/);
  assert.match(calls[1],/room = .*visible.*expires_at/);
  assert.equal(await duplicateLink(client,'chat','https://c.es'),null);
});

import { playlistKey, playlistExists, backfillPlaylists } from './src/routes/chatLinks.js';
test('Un mismo list prevalece sobre distintos vídeos de inicio', () => {
  const key = playlistKey({text:'https://youtube.com/playlist?list=PLabcdefghij'});
  assert.equal(key,'playlist:PLabcdefghij');
  for (const video of ['a','b']) assert.equal(key,playlistKey({text:'https://youtu.be/'+video+'?list=PLabcdefghij&index=2'}));
});
test('Misma secuencia en JSON y lista personalizada, con títulos diferentes', () => {
  const tracks=[{videoId:'abcdefghijk'},{kind:'album',playlistId:'PLabcdefghij'}];
  const shared = playlistKey({shared_playlist:{payload:JSON.stringify({title:'A',tracks})}});
  const custom = items=>playlistKey({details:{customYouTubePlaylist:{title:'B',tracks:items}}});
  assert.ok(shared);
  assert.equal(shared,custom(tracks));
  assert.notEqual(shared,custom([...tracks].reverse()));
  assert.notEqual(shared,custom([{videoId:'abcdefghijl'},tracks[1]]));
});
test('Aplicación a mensajes antiguos sin borrar filas',async()=>{
  const rows=[{id:'4',text:'https://youtube.com/playlist?list=PLabcdefghij'}];
  const writes=[];
  await backfillPlaylists({async query(sql,args){
    if(sql.startsWith('SELECT'))return {rows:args[0]==='0'?rows:[]};
    assert.match(sql,/^UPDATE/);
    writes.push(args);
  }});
  assert.deepEqual(writes,[['playlist:PLabcdefghij','4']]);
});
test('Edición excluye el propio mensaje y adquiere el bloqueo antes de buscar',async()=>{
  const calls=[];
  assert.ok(await playlistExists({async query(sql,args){calls.push([sql,args]);return {rowCount:1};}},'musica','tracks:xyz','12'));
  assert.match(calls[0][0],/advisory_xact_lock/);
  assert.deepEqual(calls[1][1],['musica','tracks:xyz','12']);
});
