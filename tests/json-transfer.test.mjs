import test from "node:test";
import assert from "node:assert/strict";
import { loadSourceModule } from "./test-loader.mjs";
import { parseTransfer, readShoppingBackup } from "../src/services/jsonTransfer.js";
import { parseYouTubeUrl } from "../src/services/urlSafety.js";
import { prepareScannerImport } from "../src/services/scannerProductTransfer.js";
import { readPlaylistImportAsset } from "../src/services/playlistArchiveImport.js";
const load = (name, exports, globals = {}) => loadSourceModule(
  new URL("../src/services/" + name + ".js", import.meta.url),
  { replacements: [[/^import .*;$/gm, ""]], exports, globals });
const { makePlaylistBackupV2 } = await load("playlistBackupV2", ["makePlaylistBackupV2"],
  { getLocalLyrics: async () => ({text:"[00:01.00]Canción", fileName:"a.lrc"}) });
const { validatePlaylistImport } = await load("playlistImportV2", ["validatePlaylistImport"], { parseYouTubeUrl });
const { readUtilityExport } = await load("exportUtilityJson", ["readUtilityExport"], {
  makePlaylistBackupV2, getPlaylistSource: () => "local", Platform:{OS:"web"},
  AsyncStorage:{getItem:async()=>null}, api:{tutorials:{listMine:"listMine"}},
});
const round = value => parseTransfer("\uFEFF" + JSON.stringify(value));
const list = {id:"a", name:"Gijón",items:[{id:"b",qty:2,checked:true,unitPrice:1.75}]};
const archived = {...list,id:"c",archived:true};
for (const id of ["listas-compra","listas-archivadas","historial-compras"]) {
  test(id + " solo admite combinación", async () => {
    const p = await readUtilityExport(id,{activeLists:[list], archivedLists:[archived],purchaseHistory:[{total:3.5}]});
    const {partial,data} = readShoppingBackup(round(p));
    assert.equal(partial,true);
    assert.deepEqual([...data.shoppingLists,...data.archivedLists],[id==="listas-compra"?list:archived]);
  });
}
test("copia completa y rechazo de copias dañadas, duplicadas o futuras",()=>{
  const p={app:"Shopp",version:1,type:"user-data-export",data:{shoppingLists:[list],archivedLists:[archived],scanHistory:[],purchaseHistory:[]}};
  assert.deepEqual(readShoppingBackup(round(p)),{partial:false,data:p.data});
  assert.throws(()=>parseTransfer("{"));
  assert.throws(()=>readShoppingBackup({...p,version:3}));
  assert.throws(()=>readShoppingBackup({...p,data:{}}));
  assert.throws(()=>readShoppingBackup({...p,data:{...p.data,archivedLists:[list]}}));
});
test("escaneos actuales y antiguos conservan ceros iniciales",async()=>{
  const items=[{barcode:"001234",name:"Café"}];
  const p=await readUtilityExport("escaneos",{getScannedHistory:async()=>items});
  for(const copy of [p,{version:1,type:"shopp-scanned-history",items}]) {
    const q=round(copy);
    assert.equal(q.format,"shopp-scanner-products");
    assert.equal(prepareScannerImport(q.data.products)[0].barcode,"001234");
  }
});
test("biblioteca antigua y exportador de la cuenta",async()=>{
  const legacy=round({type:"shopp-library-backup",version:1,folders:[{_id:"a",key:"musica"}],links:[{folderId:"a",url:"https://example.org"}]});
  assert.equal(legacy.data.links[0].folderKey,"musica");
  assert.deepEqual(round(await readUtilityExport("biblioteca",{exportLibrary:async()=>legacy})),legacy);
});
const track={kind:"single",title:"Tema",videoId:"ABCDEFGHIJK"};
for(const id of ["classic","music"]) test(id+" JSON v2 individual y múltiple con LRC",async()=>{
  const type=id==="classic"?"shopp-youtube-classical-playlist":"shopp-youtube-playlist";
  const items=[{title:"Álbum",tracks:[{...track,lyricsFileName:"a.lrc"}]}];
  for(const copy of [await readUtilityExport(id,{getNodePlaylists:async()=>items}), await makePlaylistBackupV2(items,type,{single:true})]){
    const p=await readPlaylistImportAsset({file:{text:async()=>"\uFEFF"+JSON.stringify(copy)}});
    const [result]=validatePlaylistImport(p,type);
    assert.equal(result.tracks[0].lyricsBackup.text,"[00:01.00]Canción");
    assert.equal(result.tracks[0].videoId,track.videoId);
  }
});
for(const id of ["noticias","tutoriales"]) test(id+" incluye tipo y URL",async()=>{
  const p=round(await readUtilityExport(id,{convex:{query:async()=>[{title:"Uno",tracks:[track]}]}}));
  assert.equal(p.playlists[0].type,id==="noticias"?"shopp-youtube-news-item":"shopp-youtube-tutorial");
  assert.equal(parseYouTubeUrl(p.playlists[0].tracks[0].url).videoId,track.videoId);
});
test("recetas con acentos y etiquetas",async()=>{
  const r=await load("recipesStorage",["buildRecipesExport","parseRecipesImport"]);
  const copy=r.buildRecipesExport([{title:"Salmón",productTags:["limón"]}]);
  assert.deepEqual(r.parseRecipesImport(round(copy)),copy.recipes);
});
