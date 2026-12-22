import test from 'node:test';
import assert from 'node:assert/strict';
import {publicCard} from '../shopp-node-postgres/server/src/publicCardData.js';
import {preparePublicCards} from '../src/services/preparePublicCards.js';
import {musicRoute} from '../src/services/musicQr.js';
import {videoIdFromTrack,youtubePlaylistIdFromTrack} from '../src/services/musicCardLinks.js';

const origin='https://ramworks.netlify.app';
const id='5e522c62-5b13-46c2-9cef-383b779877ac';
const args={
 entries:[{title:'Calles de Gijón I',author:'Gijón del Alma',trackIndices:[1]}],
 tracks:[{videoId:'12345678901',title:'Uno'},{videoId:'abcdefghijk',title:'Dos',email:'private'}],
 playlistId:'private-id',mode:'single',includeLyrics:true,overrides:{},
 getLocalLyrics:async t=>({text:'[00:02]'+t.title}),videoIdFromTrack,youtubePlaylistIdFromTrack
};
async function card(opts={}) {return (await preparePublicCards({...args,...opts}))[0];}
test('Publica solo la canción elegida y su LRC',async()=>{
 const input=await card();
 const {payload}=publicCard({...input,owner_id:'private',token:'private'});
 assert.equal(payload.tracks[0].lyrics,'[00:02]Dos');
 assert.equal(payload.tracks[0].title,'Calles de Gijón I');
 assert.equal(payload.tracks.length,1);
 assert.doesNotMatch(JSON.stringify(payload),/private|12345678901|source_key/);
});
test('Desmarcar letras impide leerlas y publicarlas', async()=>{
 const c=await card({includeLyrics:false,getLocalLyrics:()=>assert.fail()});
 assert.equal(c.tracks[0].lyrics,'');
});
test('La clave sobrevive a cambios de título y letras',async()=>{
 const c=await card({entries:[{...args.entries[0],title:'Otro'}],overrides:{1:{text:'Otra'}}});
 assert.equal(c.key,(await card()).key);
 assert.equal(c.tracks[0].lyrics,'Otra');
 assert.notEqual(c.key,(await card({playlistId:'another'})).key);
});
test('Playlist conserva orden y distingue álbum de vídeo',async()=>{
 const c=await card({mode:'playlist',entries:[{title:'Lista'}],tracks:[...args.tracks,{kind:'album',playlistId:'PL1234567890',videoId:'12345678901'}]});
 assert.deepEqual(publicCard(c).payload.tracks.map(t=>t.videoId||t.playlistId),['12345678901','abcdefghijk','PL1234567890']);
});
test('Rechaza pistas, imágenes y tamaños inválidos',async()=>{
 const c=await card();
 for(const props of [{tracks:[]},{tracks:Array(201).fill(c.tracks[0])},{tracks:[{videoId:'bad'}]},
 {tracks:[{...c.tracks[0],lyrics:'a'.repeat(90001)}]},{coverUrl:'javascript:alert()'}])
 assert.throws(()=>publicCard({...c,...props}));
});
test('Escáner conserva el UUID y descarta rutas no válidas',()=>{
 const url=origin+'/?shoppCard=1&pg='+id;
 assert.equal(musicRoute(url,origin),url+'&published=1');
 assert.equal(musicRoute(url+'bad',origin),'');
 assert.equal(musicRoute(url.replace(origin,'https://example.org'),origin),'');
});

test('QR completo conserva el orden hasta 200 pistas y rechaza la 201', async()=>{
 const tracks=Array.from({length:201},(_,i)=>({videoId:String(i).padStart(11,'0'), title:'Tema '+i}));
 const prepare=n=>card({entries:[{title:'Lista'}],mode:'playlist',tracks:tracks.slice(0,n),includeLyrics:false});
 for(const n of [1,20,21,100,200]){
   const {payload}=publicCard(await prepare(n));
   assert.deepEqual(payload.tracks.map(t=>t.videoId), tracks.slice(0,n).map(t=>t.videoId));
 }
 await assert.rejects(prepare(201),/200 pistas/);
});
