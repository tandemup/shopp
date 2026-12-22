import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';
import { preparePlaylistArtwork } from './preparePlaylistArtwork';
import { API_BASE_URL } from '@/src/api/config';
import { apiClient } from '@/src/api/httpClient';
import { isPlaylistArtwork } from './playlistArtwork';

const path = 'api/v1/artworks';
const prefix = API_BASE_URL.replace(/\/+$/, '') + '/' + path + '/';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export const localArtworkApi = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(prefix);
export const artworkApiReady = localArtworkApi || /^https:\/\//i.test(prefix);

// A failed cache write never invalidates a successful server operation.
async function cache(key, value, list = false) {
  if (typeof indexedDB === 'undefined') {
    if (typeof Platform === 'undefined' || Platform.OS === 'web') return;
    const root = '@shopp/artworks/';
    try {
      if (list) return (await AsyncStorage.getAllKeys()).filter(k=>k.startsWith(root)).map(k=>k.slice(root.length));
      if (value === undefined) return await AsyncStorage.getItem(root+key);
      if (value === null) return await AsyncStorage.removeItem(root+key);
      await AsyncStorage.setItem(root+key,value);
      return key;
    } catch { return; }
  }
  return new Promise((resolve,reject) => {
    const req = indexedDB.open('shopp-private-artwork-v1',1);
    req.onupgradeneeded = () => req.result.createObjectStore('covers');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction('covers',value === undefined ? 'readonly' : 'readwrite');
        const store = tx.objectStore('covers');
        const op = list ? store.getAllKeys() : value === null ? store.delete(key)
          : value === undefined ? store.get(key) : store.put(value,key);
        tx.oncomplete = () => resolve(op.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  }).catch(() => undefined);
}

export function privateArtwork(owner, runWithSession) {
  const request = (route, options) => {
    if (!owner || !artworkApiReady) throw new Error('Inicia sesión y configura la API HTTPS para utilizar carátulas privadas.');
    return runWithSession(accessToken => apiClient.request(route,{...options,accessToken}));
  };
  const key = id => JSON.stringify([prefix,owner,id]);

  const pending = key('pending') + ':';
  async function fingerprint(image) {
    if (globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(image)));
      return Array.from(digest).join('-');
    }
    return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,image);
  }
  async function link(image) {
    if (!owner || !image) return null;
    const hash = await fingerprint(image);
    const id = await cache(key('ref:'+hash));
    return id && uuid.test(id) ? prefix+id : null;
  }
  async function remember(image) {
    if (!owner || !artworkApiReady || !isPlaylistArtwork(image)) return false;
    const hash = await fingerprint(image);
    if (await cache(key('ref:'+hash))) return true;
    return Boolean(await cache(pending+hash,image));
  }
  async function resume() {
    if (!owner || !artworkApiReady) return 0;
    const keys = await cache(null,undefined,true);
    let count = 0, failure;
    for (const ref of keys || []) {
      if (!ref.startsWith(pending)) continue;
      const image = await cache(ref);
      if (!image) continue;
      try {
        await upload(image);
        await cache(ref,null);
        count++;
      } catch (error) {
        failure = error;
        if (error.code === 'network_error' || error.status === 401) break;
      }
    }
    if (failure) throw failure;
    return count;
  }
  async function indexImage(id,image) {
    await cache(key(id),image);
    await cache(key('ref:'+await fingerprint(image)),id);
  }
  async function upload(source) {

    const known = await link(source);
    if (known) return known;
    const image = /^https:/i.test(source) ? await preparePlaylistArtwork(source,{picked:true}) : source;
    const {id} = await request(path,{method:'POST',body:{image,owner}});
    if (!uuid.test(id)) throw new Error('El servidor no devolvió una referencia válida.');
    await indexImage(id,image);
    if (source !== image) await cache(key('ref:'+await fingerprint(source)),id);

    return prefix+id;
  }
  async function gallery(page=0) {
    const data = await request(path+'?page='+page);
    const items = await Promise.all(data.items.map(async row => {
      if (!uuid.test(row.id)) throw new Error('Identificador de imagen inválido.');
      const item = {artworkStorage:'shopp-private-v1',artworkUrl:prefix+row.id,tracks:[]};
      await restore(item);
      return {...row,image:item.artworkUrl};
    }));
    return {items,more:data.more};
  }
  async function restore(payload) {
    if (payload?.artworkStorage !== 'shopp-private-v1') return;
    if (!owner || !artworkApiReady) throw new Error('Inicia sesión para importar las carátulas privadas.');
    const lists = payload.playlists ?? [payload];
    const loaded = new Map();
    for (const list of lists) {
      for (const item of [list,...list.tracks]) {
        const url = item.artworkUrl;
        if (!url) continue;
        const id = typeof url === 'string' && url.startsWith(prefix) && url.slice(prefix.length);
        if (!id || !uuid.test(id)) throw new Error('La carátula pertenece a otro servidor o su URL no es válida. Exporta en Base64 para cambiar de servidor.');
        let image = loaded.get(id) || await cache(key(id));
        if (!image) {
          const result = await request(path+'/'+id+'?format=json');
          image = result.image;
          if (!isPlaylistArtwork(image) || !image.startsWith('data:')) throw new Error('El servidor devolvió una carátula inválida.');
          await cache(key(id),image);
        }
        if (!loaded.has(id)) await cache(key("ref:"+await fingerprint(image)),id);
        loaded.set(id,image);
        item.artworkUrl = image;
      }
    }
  }
  return {upload,restore,remember,resume,link,gallery};
}
