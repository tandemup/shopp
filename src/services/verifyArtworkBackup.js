// Base de prueba independiente. No abre la base de playlists de Shopp.
const DB = 'shopp-artwork-roundtrip-v1';
const STORE = 'copies';
function openTest() {
  return new Promise((ok,fail)=>{
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
    req.onsuccess=()=>ok(req.result);
    req.onerror=()=>fail(req.error);
  });
}
function transaction(db,mode,operation) {
  return new Promise((ok,fail)=>{
    const tx=db.transaction(STORE,mode);
    const req=operation(tx.objectStore(STORE));
    tx.oncomplete=()=>ok(req.result);
    tx.onabort=()=>fail(tx.error || new Error('No se pudo completar la prueba en IndexedDB.'));
  });
}
function encode(blob) {
  return new Promise((ok,fail)=>{
    const reader=new FileReader();
    reader.onload=()=>ok(reader.result.slice(reader.result.indexOf(',')+1));
    reader.onerror=()=>fail(reader.error);
    reader.readAsDataURL(blob);
  });
}
export async function verifyArtworkBackup(backup) {
  const original=JSON.stringify(backup,(_,value)=>{
    if (value instanceof Blob) throw new Error('La copia contiene un Blob previo. Se ha cancelado para evitar que se convierta en un objeto vacío.');
    return value;
  });
  const copy=JSON.parse(original);
  const fields=[];
  const unique=new Map();
  let links=0;
  function collect(obj,path=[]) {
    for (const [key,value] of Object.entries(obj)) {
      if (value && typeof value==='object') { collect(value,[...path,key]); continue; }
      if (typeof value!=='string' || !value) continue;
      const match=/^data:(image\/(?:png|jpeg|webp));base64,/i.exec(value);
      if (!match) {
        if (value.startsWith('blob:')) throw new Error('Una imagen tiene una dirección temporal. Vuelve a elegirla desde un archivo antes de exportar.');
        if (/^(artworkUrl|coverImage|imageUrl|coverUrl|cover|thumbnail)$/.test(key) && /^https?:/i.test(value)) links++;
        if (/^data:image/i.test(value)) throw new Error('Formato de imagen incompatible con la importación.');
        continue;
      }
      if (!unique.has(value)) {
        const binary=atob(value.slice(match[0].length));
        if (!binary.length) throw new Error('Hay una carátula vacía.');
        const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
        unique.set(value,{index:unique.size,blob:new Blob([bytes],{type:match[1]})});
      }
      const index=unique.get(value).index;
      obj[key]=index;
      fields.push({path:[...path,key],prefix:match[0],index});
    }
  }
  collect(copy);
  if (!fields.length) return { backup: copy, count: 0, unique: 0, links };
  const id=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  const db=await openTest();
  let inserted=false;
  try {
    await transaction(db,'readwrite',store=>store.add({copy,blobs:[...unique.values()].map(item=>item.blob)},id));
    inserted=true;
    const saved=await transaction(db,'readonly',store=>store.get(id));
    const images=await Promise.all(saved.blobs.map(encode));
    for (const {path,prefix,index} of fields) {
      const parent=path.slice(0,-1).reduce((obj,k)=>obj[k],saved.copy);
      if (parent[path[path.length-1]]!==index) throw new Error('Referencia de imagen incorrecta.');
      parent[path[path.length-1]]=prefix+images[index];
    }
    if (JSON.stringify(saved.copy)!==original) throw new Error('La copia reconstruida difiere del JSON inicial. Exportación cancelada.');
    return {backup:saved.copy,count:fields.length,unique:unique.size,links};
  } finally {
    try { if (inserted) await transaction(db,'readwrite',store=>store.delete(id)); }
    finally { db.close(); }
  }
}
