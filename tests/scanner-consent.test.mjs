import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source = readFileSync(new URL('../shopp-node-postgres/server/src/routes/scanHistory.js', import.meta.url),'utf8');
test('guardar solo el código requiere confirmación y respeta el propietario',async()=>{
  let handler;
  const calls=[];
  const router={post(path,fn){if(path==='/code') handler=fn},use(){},get(){},put(){},delete(){}};
  Function('Router','pool','requireAuth',source.replace(/^import .*$/gm,'').replaceAll('export ',''))(()=>router,{query:async(...args)=>calls.push(args)},()=>{});
  const run=async body=>{
    const res={status(n){this.code=n;return this},json(){return this.code||200}};
    await handler({body,auth:{user:{id:'me'}}},res,e=>{throw e});
    return res.code||200;
  };
  const barcode='00123456';
  for(const consent of [undefined,false,'true']) assert.equal(await run({barcode,consent}),403);
  assert.equal(await run({barcode:'xyz',consent:true}),400);
  assert.equal(calls.length,0);
  assert.equal(await run({barcode,consent:true,owner_id:'other',notes:'private'}),200);
  assert.deepEqual(calls[0][1].slice(0,2),['me',barcode]);
  assert.match(calls[0][0],/ON CONFLICT .* DO NOTHING/);
  assert.ok(!JSON.stringify(calls).includes('private'));
});
