import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
function fixture(persist=false){
  const db=[], handlers={};
  const pool={async query(sql,args){
    if(sql.startsWith('INSERT')){
      const [id,user,image,mime_type,,,hash]=args;
      if(db.some(r=>r.user===user && r.hash===hash))return {rows:[],rowCount:0};
      db.push({id,user,image,mime_type,hash});
      return {rows:[{id}],rowCount:1};
    }
    if(sql.startsWith('SELECT id,width')) {
      assert.match(sql,/WHERE user_id=\$1/);
      return {rows:db.filter(r=>r.user===args[0]).slice(args[1],args[1]+7).map(({id})=>({id,width:1,height:1}))};
    }
    if(sql.startsWith('SELECT id')) return {rows:db.filter(r=>r.user===args[0]&&r.hash===args[1])};
    assert.match(sql,/WHERE id=\$1 AND user_id=\$2/);
    return {rows:db.filter(r=>r.id===args[0]&&r.user===args[1])};
  }};
  const router={use(){},post(path,parser,fn){handlers.post=fn},get(path,fn){handlers[path==='/'?'list':'get']=fn}};
  new Function('Router','json','pool','requireAuth','randomUUID','createHash',source('shopp-node-postgres/server/src/routes/musicArtworks.js'))(()=>router,()=>{},pool,()=>{},randomUUID,createHash);
  const api={async request(path,{accessToken,body}){
    if(api.offline) throw Object.assign(Error('offline'),{code:'network_error'});
    let result,status=200;
    const res={set(){return this},status(n){status=n;return this},json(obj){result=obj}};
    await handlers[body?'post':path.includes('?page=')?'list':'get']({auth:{user:{id:accessToken}},body,params:{id:path.split('?')[0].split('/').pop()},query:{format:'json',page:path.split('?page=')[1]}},res);
    if(status>=400)throw Error(String(status));
    return result;
  }};
  const cache=new Map();
  const storage={getAllKeys:async()=>[...cache.keys()],setItem:async(k,v)=>cache.set(k,v),getItem:async k=>cache.get(k),removeItem:async k=>cache.delete(k)};
  const service=new Function('apiClient','API_BASE_URL','Platform','AsyncStorage',source('src/services/playlistArtwork.js')+source('src/services/privateArtwork.js')+';return privateArtwork')(api,'https://api.example.test',persist?{OS:'ios'}:undefined,storage);
  return {db,api,client:user=>service(user,fn=>fn(user))};
}
test('Private URL, deduplication and same-owner restoration',async()=>{
  const {db,client}=fixture();
  const url=await client('alice').upload(image);
  assert.equal(await client('alice').upload(image),url);
  assert.equal(db.length,1);
  const payload={artworkStorage:'shopp-private-v1',tracks:[{artworkUrl:url,translationLrc:{text:'texto'}}]};
  assert.doesNotMatch(JSON.stringify(payload),/alice|base64/);
  await assert.rejects(client('bob').restore(payload),/404/);
  await client('alice').restore(payload);
  assert.equal(payload.tracks[0].artworkUrl,image);
  assert.equal(payload.tracks[0].translationLrc.text,'texto');
  assert.notEqual(await client('bob').upload(image),url);
});
test('Reject invalid image, oversized dimensions and foreign URL. Leave legacy JSON intact',async()=>{
  const a=fixture().client('alice');
  await assert.rejects(a.upload('data:image/jpeg;base64,AAAA'),/400/);
  const bytes=Buffer.from(image.split(',')[1],'base64');
  bytes.writeUInt32BE(513,16);
  await assert.rejects(a.upload('data:image/png;base64,'+bytes.toString('base64')),/400/);
  const old={artworkUrl:'https://example.test/cover.png',tracks:[]};
  await a.restore(old);
  assert.equal(old.artworkUrl,'https://example.test/cover.png');
  await assert.rejects(a.restore({...old,artworkStorage:'shopp-private-v1'}),/otro servidor/);
});
test('Offline queue survives reopening, stays private and reuses the saved URL',async()=>{
  const {client,api,db}=fixture(true);
  api.offline=true;
  assert.ok(await client('alice').remember(image));
  await assert.rejects(client('alice').resume(),/offline/);
  api.offline=false;
  assert.equal(await client('bob').resume(),0);
  assert.equal(await client('alice').resume(),1);
  assert.equal(await client('alice').resume(),0);
  const url=await client('alice').link(image);
  assert.ok(url.endsWith(db[0].id));
  assert.equal(await client('bob').link(image),null);
  assert.equal((await client('bob').gallery()).items.length,0);
  assert.equal((await client('alice').gallery()).items[0].image,image);
  api.offline=true;
  assert.equal(await client('alice').upload(image),url);
});
test('Gallery pages contain up to six images and rebuild cached references',async()=>{
  const {client,db}=fixture(true);
  for(let n=0;n<7;n++)db.push({id:randomUUID(),user:'alice',mime_type:'image/png',image:Buffer.from(image.split(',')[1],'base64')});
  const first=await client('alice').gallery();
  assert.equal(first.items.length,6);
  assert.equal(first.more,true);
  const last=await client('alice').gallery(1);
  assert.equal(last.items.length,1);
  assert.equal(last.more,false);
  assert.ok((await client('alice').link(image)).endsWith(last.items[0].id));
});
