// Native fallback. Storage is serialized under a versioned key to avoid collisions.
import AsyncStorage from '@react-native-async-storage/async-storage';
const KEY='@shopp/local-playlists/v2';
const assertType=t=>{ if(!['playlist','classical'].includes(t)) throw new Error('Colección inválida'); };
const uid=()=>`local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const read=async()=>JSON.parse((await AsyncStorage.getItem(KEY)) || '{"items":[],"migrations":[]}');
const write=async data=>AsyncStorage.setItem(KEY,JSON.stringify(data));
// A serialized queue avoids lost updates from simultaneous writes within this JS runtime.
let queue=Promise.resolve();
const modify = (fn, afterWrite, onFailure) => {
  const next = queue.then(async () => {
    const data = await read();
    let result;
    try {
      result = await fn(data);
      await write(data);
    } catch (error) {
      await onFailure?.();
      throw error;
    }
    await afterWrite?.();
    return result;
  });
  queue = next.catch(() => {});
  return next;
};
export async function list(type){assertType(type); return (await read()).items.filter(x=>x.collectionType===type).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));}
export async function get(id){return (await read()).items.find(x=>x.id===id)||null;}
export async function create(item){assertType(item.collectionType); return modify(data=>{const id=item.id||uid(),now=Date.now();if(data.items.some(x=>x.id===id))throw new Error('ID duplicado');data.items.push({...item,id,_id:id,createdAt:item.createdAt||now,updatedAt:item.updatedAt||now});return id;});}
export async function update(id,changes,{unassignedOnly=false}={}){return modify(data=>{const i=data.items.findIndex(x=>x.id===id);if(i<0)throw new Error('Playlist inexistente');const old=data.items[i];if(unassignedOnly&&old.localOwnerId)throw new Error('Playlist ya vinculada');data.items[i]={...old,...changes,id,_id:id,collectionType:old.collectionType,updatedAt:Date.now()};return data.items[i];});}
// Native equivalent of the web transaction API. LRC values stay in
// AsyncStorage and playlist metadata retains the same shape as IndexedDB.
export async function saveWithLyrics(id,item,lyricsChanges=[],{ preserveTimestamps = false } = {}){
  assertType(item.collectionType);
  if(!Array.isArray(item.tracks)||!Array.isArray(lyricsChanges))throw new Error('Datos de playlist inválidos');
  const scopedKey = /^@shopping\/playlist-lyrics\/track:[A-Za-z0-9_-]+$/;
  const obsoleteKeys = new Set();
  return modify(async data=>{
    const nextId = id || item.id || uid();
    const index = data.items.findIndex(playlist => playlist.id === nextId);
    if (id && index < 0) throw new Error('Playlist inexistente');
    if (!id && index >= 0) throw new Error('Ya existe una playlist con este identificador.');
    const old=index>=0?data.items[index]:null;
    if(old&&old.collectionType!==item.collectionType)throw new Error('Colección incorrecta');
    const now = Date.now();
    const record={...old,...item,id:nextId,_id:nextId,collectionType:item.collectionType,
      createdAt:(preserveTimestamps && item.createdAt) || old?.createdAt || now,
      updatedAt:preserveTimestamps ? item.updatedAt : now};
    const other=data.items.filter(x=>x.id!==nextId);
    const inUse=new Set([...other,...[record]].flatMap(p=>(p.tracks||[]).filter(t=>!t.lyricsDisabled&&typeof t.lyricsKey==='string').map(t=>t.lyricsKey)));
    for(const change of lyricsChanges){
      if(typeof change?.key!=='string'||!scopedKey.test(change.key))throw new Error('Clave LRC individual no válida');
      if(change.remove){if(!inUse.has(change.key))obsoleteKeys.add(change.key);continue;}
      if(typeof change?.record?.text!=='string'||new TextEncoder().encode(change.record.text).length>512*1024||!String(change.record.fileName||'').toLowerCase().endsWith('.lrc'))throw new Error('Contenido LRC inválido');
      await AsyncStorage.setItem(change.key,JSON.stringify(change.record));
    }
    if(old){data.items[index]=record;}else{data.items.push(record);}
    if(old)for(const track of old.tracks||[]){
      if(scopedKey.test(track.lyricsKey)&&!inUse.has(track.lyricsKey))obsoleteKeys.add(track.lyricsKey);
    }
    return nextId;
  }, async () => {
    // A failed playlist write must leave the old lyrics attached and readable.
    for (const key of obsoleteKeys) await AsyncStorage.removeItem(key).catch(() => {});
  });
}
export async function remove(id){return modify(async data=>{const removed=data.items.find(x=>x.id===id);if(!removed)return false;data.items=data.items.filter(x=>x.id!==id);const inUse=new Set(data.items.flatMap(p=>(p.tracks||[]).filter(t=>!t.lyricsDisabled&&typeof t.lyricsKey==='string').map(t=>t.lyricsKey)));for(const track of removed.tracks||[])if(track.lyricsKey&&!inUse.has(track.lyricsKey))await AsyncStorage.removeItem(track.lyricsKey);return true;});}
export async function replaceAll(type,items){assertType(type);if(!Array.isArray(items)||items.some(x=>x.collectionType!==type))throw new Error('Colección incorrecta');return modify(data=>{data.items=[...data.items.filter(x=>x.collectionType!==type),...items.map(x=>({...x,id:x.id||uid()}))];return items.length;});}
export async function stageBackup(type,items,lyrics,migrationId){assertType(type);if(!Array.isArray(items)||items.some(x=>x.collectionType!==type))throw new Error('Migración inválida');if(lyrics.length) throw new Error('Migración nativa de letras LRC no habilitada: utiliza PWA para importar este respaldo completo.');return modify(data=>{if(data.items.some(x=>x.collectionType===type))throw new Error('Ya existen playlists locales: se ha cancelado la migración');data.items.push(...items);data.migrations.push({id:migrationId,type,count:items.length,status:'staged',at:Date.now()});return {count:items.length,lyrics:0,migrationId,warning:'LRC no migrados en esta fase nativa'};});}

const signature=item=>`${String(item.title||'').trim().toLowerCase()}|${(item.tracks||[]).map(track=>track.videoId||track.playlistId||'').join(',')}`;

const undoKey = type => 'undo-import-v1:' + type;
const revision = rows => JSON.stringify(rows.map(p => [p.id, p.updatedAt]).sort());
export async function importBatch(type, items, lyrics, { replace = false, ownerId } = {}) {
  assertType(type);
  const scopedKey = /^@shopping\/playlist-lyrics\/track:[A-Za-z0-9_-]+$/;
  if (!Array.isArray(items) || items.some(item => item.collectionType !== type) || !Array.isArray(lyrics)) {
    throw new Error('Datos de importación no válidos');
  }
  if (lyrics.some(entry => !scopedKey.test(entry?.key) || typeof entry?.record?.text !== 'string' ||
    new TextEncoder().encode(entry.record.text).length > 512 * 1024 ||
    !String(entry.record.fileName || '').toLowerCase().endsWith('.lrc'))) {
    throw new Error('LRC de importación inválida');
  }
  const obsoleteLyrics = new Set();
  const previousLyrics = new Map();
  return modify(async data => {
    const inScope = item => item.collectionType === type && (ownerId === undefined || item.localOwnerId === ownerId);
    const existing = data.items.filter(inScope);
    if (replace && !items.length) throw new Error('El archivo está vacío.');
    const known = new Set(replace ? [] : existing.map(signature));
    if (replace) data.items = data.items.filter(item => !inScope(item));
    const result = { added: 0, skipped: 0, lyricsRestored: 0, conflicts: 0, replaced: replace ? existing.length : 0 };
    for (const item of items) {
      const sig = signature(item);
      if (known.has(sig)) {
        result.skipped++;
        continue;
      }
      const now = Date.now(), id = uid();
      data.items.push({ ...item, ...(ownerId === undefined ? {} : { localOwnerId: ownerId }), id, _id: id, createdAt: now, updatedAt: now });
      known.add(sig);
      result.added++;
    }
    const referenced = new Set(data.items.flatMap(playlist => (playlist.tracks || [])
      .filter(track => !track.lyricsDisabled && scopedKey.test(track.lyricsKey))
      .map(track => track.lyricsKey)));
    for (const { key, record } of lyrics) {
      if (!referenced.has(key)) continue;
      const raw = await AsyncStorage.getItem(key);
      let prior;
      try { prior = raw ? JSON.parse(raw) : null; } catch {}
      if (String(prior?.text || '').trim()) {
        if (prior.text !== record.text) result.conflicts++;
        continue;
      }
      if (!previousLyrics.has(key)) previousLyrics.set(key, raw);
      await AsyncStorage.setItem(key, JSON.stringify(record));
      result.lyricsRestored++;
    }
    if (replace) {
      for (const playlist of existing) for (const track of playlist.tracks || []) {
        if (scopedKey.test(track.lyricsKey) && !referenced.has(track.lyricsKey)) obsoleteLyrics.add(track.lyricsKey);
      }
    }
    if (ownerId === undefined && (result.added || result.replaced)) {
      const key = undoKey(type);
      const snapshot = { rows: existing, after: revision(data.items.filter(inScope)), lyrics: [] };
      for (const k of obsoleteLyrics) {
        const raw = await AsyncStorage.getItem(k);
        if (raw !== null) snapshot.lyrics.push([k, raw]);
      }
      delete data[key + ":redo"];
      data[key] = [snapshot, ...(data[key] || [])].slice(0, 5);
    }
    return result;
  }, async () => {
    for (const key of obsoleteLyrics) await AsyncStorage.removeItem(key).catch(() => {});
  }, async () => {
    for (const [key, raw] of previousLyrics) {
      if (raw == null) await AsyncStorage.removeItem(key).catch(() => {});
      else await AsyncStorage.setItem(key, raw).catch(() => {});
    }
  });
}


function describeChange(current, snapshot) {
  const ids = new Set(snapshot.rows.map(row => row.id));
  const removed = current.filter(row => !ids.has(row.id)).length;
  return { before: current.length, after: snapshot.rows.length, removed,
    added: snapshot.rows.length - current.length + removed,
    token: JSON.stringify([snapshot.after, revision(snapshot.rows)]) };
}

export async function undoImport(type, token) { return moveHistory(type, false, false, token); }
export async function redoImport(type, token) { return moveHistory(type, true, false, token); }
export async function previewImportHistory(type, redo) { return moveHistory(type, redo, true); }

async function moveHistory(type, redo, preview, token) {

  assertType(type);
  const cleanup = [];
  const key = undoKey(type), redoKey = key + ':redo';
  const destination = redo ? key : redoKey;
  const run = preview ? fn => queue.then(async () => fn(await read())) : modify;
  return run(async data => {
    const stack = data[redo ? redoKey : key], snapshot = stack?.[0];
    if (!snapshot) return 'empty';
    const current = data.items.filter(p => p.collectionType === type);
    if (revision(current) !== snapshot.after) return 'changed';
    const info = describeChange(current, snapshot);
    if (preview) return info;
    if (token && token !== info.token) return 'changed';
    const inverse = { rows: current, after: revision(snapshot.rows), lyrics: [] };
    for (const [key, raw] of snapshot.lyrics) {
      if (await AsyncStorage.getItem(key) === null) await AsyncStorage.setItem(key, raw);
    }
    data.items = [...data.items.filter(p => p.collectionType !== type), ...snapshot.rows];
    const keys = rows => new Set(rows.flatMap(p => (p.tracks || []).map(t => t.lyricsKey)));
    const keep = keys(data.items);
    for (const key of keys(current)) {
      if (/^@shopping\/playlist-lyrics\/track:[A-Za-z0-9_-]+$/.test(key) && !keep.has(key)) cleanup.push(key);
    }
    for (const k of cleanup) {
      const raw = await AsyncStorage.getItem(k);
      if (raw != null) inverse.lyrics.push([k, raw]);
    }
    data[destination] = [inverse, ...(data[destination] || [])].slice(0, 5);
    stack.shift();
    return 'ok';
  }, async () => {
    for (const key of cleanup) await AsyncStorage.removeItem(key).catch(() => {});
  });
}
