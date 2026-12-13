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
