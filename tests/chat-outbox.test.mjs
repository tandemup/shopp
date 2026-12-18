import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const code = readFileSync(new URL('../src/services/chatOutbox.js',import.meta.url),'utf8').replace(/^import .*$/gm,'').replace(/export /g,'');
function fixture(){
  const data = new Map(), sent = [];
  const row = {id:'p',localOwnerId:'A',updatedAt:123,shareable:true};
  const storage = {getAllKeys:()=>[...data.keys()],getJSON:k=>data.get(k),setJSON:(k,v)=>data.set(k,v),remove:k=>data.delete(k)};
  const api = {sharePlaylist: async (token,b)=>sent.push(b.requestId),confirmPlaylistDownload:async(t,b)=>sent.push(b.messageId)};
  const q = Function('storage','nodeChatApi','randomUUID','repo','API_BASE_URL',code+';return {enqueue,pending,flush,discard}')(storage,api,randomUUID,{get:()=>row},'local');
  return {q,api,sent,row};
}
test('retry and account isolation',async()=>{
 const {q,api,sent,row}=fixture(), send=api.sharePlaylist;
 const id=await q.enqueue('A','share',{payload:'{}'},row);
 assert.equal(id,await q.enqueue('A','share',{payload:'{}'},row));
 await q.flush('B','b');assert.equal(sent.length,0);
 api.sharePlaylist=async()=>{throw new Error('offline')};
 await q.flush('A','a');assert.equal((await q.pending('A')).length,1);
 api.sharePlaylist=send;
 await Promise.all([q.flush('A','a'),q.flush('A','a')]);
 assert.deepEqual(sent,[id]);assert.equal((await q.pending('A')).length,0);
});
test('revoked permission stops queued publishing',async()=>{
 const {q,row,sent}=fixture();
 const id=await q.enqueue('A','share',{payload:'{}'},row);row.shareable=false;
 await q.flush('A','a');assert.ok((await q.pending('A'))[0].error);assert.equal(sent.length,0);
 await q.discard('A',id);assert.deepEqual(await q.pending('A'),[]);
});
test('cancel and download confirmation',async()=>{
 const {q,row,sent}=fixture();
 await q.discard('A',await q.enqueue('A','share',{payload:'{}'},row));
 await q.enqueue('A','download',{messageId:'8'});
 await q.flush('A','a');assert.deepEqual(sent,['8']);
});
test('offline shell and static assets, no API or authorization caching', async()=>{
 const events={},files=new Map();
 const worker=readFileSync(new URL('../public/sw.js',import.meta.url),'utf8').replace('/*PRECACHE*/[]','["/main.js"]');
 const mock={location:{origin:'https://test.local'},addEventListener:(k,fn)=>events[k]=fn,skipWaiting:()=>{}};
 const cache={addAll:async requests=>requests.forEach(r=>files.set(r.url,'cached')),match:req=>files.get(req.url||req)};
 Function('self','caches','Request','fetch',worker)(mock,{open:async()=>cache},class {constructor(url){this.url=url}},async()=>{throw Error('offline')});
 let installation;
 events.install({waitUntil:p=>installation=p});await installation;
 const load=(path,mode,auth=false)=>{
   let result;
   events.fetch({request:{url:'https://test.local'+path,method:'GET',mode,headers:{has:()=>auth}},respondWith:p=>result=p});
   return result;
 };
 assert.equal(await load('/app','navigate'),'cached');
 assert.equal(load('/api/v1/chat/messages','navigate'),undefined);
 assert.equal(load('/main.js','cors',true),undefined);
 assert.equal(load('/version.json','cors'),undefined);
 assert.ok(files.has('/main.js'));
});
