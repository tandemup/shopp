import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { concertGroups, moveConcertGroup, groupExistingMovements, ungroupConcert, nextConcertIndex } from '../src/services/classicalConcerts.js';
const raw = f => readFile(new URL('../src/'+f, import.meta.url),'utf8');
const strip = s => s.replace(/^import\s+[^;]+;\s*$/gm,'').replace(/export\s+(?=(?:async\s+)?function|const|let)/g,'');
const urlCode = (await raw('services/urlSafety.js')).replace(/export\s+default\s+\{[\s\S]*?\};/g,'');
const parseYouTubeUrl = new Function(strip(urlCode)+'\nreturn parseYouTubeUrl;')();
const valid = new Function('parseYouTubeUrl','getLocalLyrics','saveLocalLyrics','isPlaylistArtwork',strip(await raw('services/playlistImportV2.js'))+'\nreturn validatePlaylistBackupV2;')(parseYouTubeUrl,()=>null,()=>{},()=>false);
const backup = new Function('getLocalLyrics',strip(await raw('services/playlistBackupV2.js'))+'\nreturn makePlaylistBackupV2;')(async t=>t.lyricsKey?{text:'[00:02.00]Test',fileName:'x.lrc'}:null);
  const source=await raw('screens/auth/node/NodePlaylistCollectionScreen.js');
  const functions=source.slice(source.indexOf('let draftSequence = 0;'),source.indexOf('export default function NodePlaylistCollectionScreen'));
  const api=new Function('urlFor','parseYouTubeUrl','identity','isPlaylistArtwork','CLASSICAL_FIELDS','concertGroups','newLyricsStorageKey','lyricsFileSize',functions+'\nreturn {makeDraft,parseDraft};')(
    track=>`https://www.youtube.com/watch?v=${track.videoId}`,parseYouTubeUrl,t=>t.videoId,()=>true,[],concertGroups,()=>'',()=>0);
import {queueIndex,filterQueue} from '../src/services/playlistWindow.js';
const route=await raw('../shopp-node-postgres/server/src/routes/playlistCollection.js');
const validate=new Function(route.slice(route.indexOf('const idPattern'),route.indexOf('function fromRow'))+';return validatePlaylist')();
const tracks=Array.from({length:1001},(_,i)=>({kind:'single',videoId:String(i).padStart(11,'0'),title:'Órgano '+(i+1),artworkUrl:''}));
for(const kind of ['classical','music']) for(const count of [327,1000,1001]){
  test(kind+' '+count,async()=>{
    const list={id:'bach',title:'Bach',tracks:tracks.slice(0,count)};
    const type=kind==='classical'?'shopp-youtube-classical-playlist':'shopp-youtube-playlist';
    const payload=await backup([list],type,{single:true});
    const edit=()=>api.parseDraft('Bach',list.tracks.map(t=>api.makeDraft(t)),kind,{}).playlist;
    if(count>1000){
      assert.throws(edit,/1000/);
      assert.throws(()=>valid(payload,type),/1000/);
      assert.match(validate(list,kind),/1000/);
    }else{
      assert.equal(edit().tracks.length,count);
      assert.deepEqual(valid(payload,type)[0].tracks.map(t=>t.videoId),list.tracks.map(t=>t.videoId));
      assert.equal(validate(list,kind),null);
    }
  });
}
test('CD 17 y búsqueda conservan posición',()=>{
 const entries=queueIndex(concertGroups(tracks.slice(0,327)),{0:{title:'CD 01'},310:{title:'CD 17'}});
 assert.equal(filterQueue(entries,'organo 327','CD 17')[0].rows[0].index,326);
 assert.equal(filterQueue(entries,'','CD 17').length,17);
});
test('1000 obras y límite por concierto',()=>{
 const works=tracks.map((t,i)=>({id:String(i),title:t.title,trackKeys:[t.videoId]}));
 const list={id:'bach',title:'Bach',tracks:tracks.slice(0,1000),works:works.slice(0,1000)};
 assert.equal(validate(list,'classical'),null);
 assert.ok(validate({...list,works},'classical'));
 const movements=tracks.slice(0,101).map(t=>({...t,concertId:'c',concertTitle:'Obra'}));
 assert.match(validate({...list,tracks:movements},'classical'),/100 movimientos/);
 assert.equal(nextConcertIndex(list.tracks,309,{autoNext:true}),310);
});
