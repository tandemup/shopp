import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { concertGroups, moveConcertGroup, groupExistingMovements, ungroupConcert, nextConcertIndex } from '../src/services/classicalConcerts.js';

const tracks = ['ABCDEFGHIJK','BCDEFGHIJKL','CDEFGHIJKLM','DEFGHIJKLMN'].map((videoId, i) => ({
  kind:'single', videoId, title:`Movimiento ${i+1}`, lyricsKey: `key-${i}`, artworkUrl: '',
}));
const grouped = groupExistingMovements(tracks, 0, 3, 'concert-1', 'Concierto n.º 1');
test('tres movimientos cuentan como un único elemento, conservando los vídeos y sus datos', () => {
  assert.equal(concertGroups(grouped).length, 2);
  assert.deepEqual(concertGroups(grouped)[0].tracks.map(t => t.videoId), tracks.slice(0,3).map(t => t.videoId));
  assert.deepEqual(ungroupConcert(grouped, 'concert-1'), tracks);
  assert.equal(tracks[0].concertId, undefined);
});
test('reordenar mueve todo el concierto de forma atómica', () => {
  const moved = moveConcertGroup(grouped,0,1);
  assert.deepEqual(moved.map(t => t.videoId), [tracks[3], ...tracks.slice(0,3)].map(t => t.videoId));
  assert.equal(concertGroups(moved).length, 2);
});
test('reproducción consecutiva, repeat completo y salto a siguiente obra', () => {
  assert.equal(nextConcertIndex(grouped,0,{autoNext:false,repeat:true}),1);
  assert.equal(nextConcertIndex(grouped,1,{autoNext:false,shuffle:true}),2);
  assert.equal(nextConcertIndex(grouped,2,{repeat:true}),0);
  assert.equal(nextConcertIndex(grouped,2,{autoNext:false}),null);
  assert.equal(nextConcertIndex(grouped,2,{autoNext:true,shuffle:true,random:()=>0}),3);
  assert.equal(nextConcertIndex(grouped,3,{autoNext:true}),0);
  assert.equal(nextConcertIndex(grouped.slice(0,3),2,{autoNext:true}),null);
});
const raw = f => readFile(new URL('../src/'+f, import.meta.url),'utf8');
const strip = s => s.replace(/^import\s+[^;]+;\s*$/gm,'').replace(/export\s+(?=(?:async\s+)?function|const|let)/g,'');
const urlCode = (await raw('services/urlSafety.js')).replace(/export\s+default\s+\{[\s\S]*?\};/g,'');
const parseYouTubeUrl = new Function(strip(urlCode)+'\nreturn parseYouTubeUrl;')();
const valid = new Function('parseYouTubeUrl','getLocalLyrics','saveLocalLyrics','isPlaylistArtwork',strip(await raw('services/playlistImportV2.js'))+'\nreturn validatePlaylistBackupV2;')(parseYouTubeUrl,()=>null,()=>{},()=>false);
const backup = new Function('getLocalLyrics',strip(await raw('services/playlistBackupV2.js'))+'\nreturn makePlaylistBackupV2;')(async t=>t.lyricsKey?{text:'[00:02.00]Test',fileName:'x.lrc'}:null);
const type = 'shopp-youtube-classical-playlist';
test('exportación/importación JSON conserva agrupación, LRC y orden', async () => {
  const payload = await backup([{title:'Mozart',tracks:grouped}],type,{single:true});
  assert.equal(payload.lyricsEntries,4);
  const [restored] = valid(payload,type);
  assert.equal(concertGroups(restored.tracks).length,2);
  assert.deepEqual(restored.tracks.map(t=>t.videoId),tracks.map(t=>t.videoId));
  assert.equal(restored.tracks[0].concertTitle,'Concierto n.º 1');
  assert.equal(restored.tracks[2].lyricsBackup.text,'[00:02.00]Test');
  assert.equal(restored.tracks[3].concertId,undefined);
  payload.tracks[3].concertId='concert-1';
  payload.tracks[3].concertTitle='Distinto';
  assert.throws(()=>valid(payload,type),/Concierto inválido/);
});
test('JSON antiguo sin conciertos sigue importándose y cuenta por vídeo', async () => {
  const payload=await backup([{title:'Mozart',tracks}],type,{single:true});
  assert.equal(concertGroups(valid(payload,type)[0].tracks).length,4);
});
test('el editor conserva movimientos y elimina metadatos cuando se desagrupa', async () => {
  const source=await raw('screens/auth/node/NodePlaylistCollectionScreen.js');
  const functions=source.slice(source.indexOf('let draftSequence = 0;'),source.indexOf('export default function NodePlaylistCollectionScreen'));
  const api=new Function('urlFor','parseYouTubeUrl','identity','isPlaylistArtwork','CLASSICAL_FIELDS','concertGroups','newLyricsStorageKey','lyricsFileSize',functions+'\nreturn {makeDraft,parseDraft};')(
    track=>`https://www.youtube.com/watch?v=${track.videoId}`,parseYouTubeUrl,t=>t.videoId,()=>true,[],concertGroups,()=>'',()=>0);
  const drafts=grouped.map(t=>api.makeDraft(t));
  const result=api.parseDraft('Mozart',drafts,'classical',{}).playlist;
  assert.equal(concertGroups(result.tracks).length,2);
  assert.equal(result.tracks[0].lyricsKey,tracks[0].lyricsKey);
  const separate=api.parseDraft('Mozart',ungroupConcert(drafts,'concert-1'),'classical',{}).playlist;
  assert.equal(concertGroups(separate.tracks).length,4);
  assert.equal(separate.tracks[0].concertId,undefined);
});
