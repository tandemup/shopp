import { storage } from "@/src/storage/storage";
import { API_BASE_URL } from "@/src/api/config";
import { nodeChatApi } from "@/src/api/providers/node/chat";
import * as repo from "@/src/storage/playlists/playlistRepository";
import { randomUUID } from "expo-crypto";

const listeners = new Set();
const running = new Map();
const prefix = owner => ['chat-outbox-v1', API_BASE_URL, owner].map(encodeURIComponent).join('/') + '/';
const notify = () => listeners.forEach(fn => fn());
export function watchQueue(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export async function pending(owner) {
  if (!owner) return [];
  const keys = (await storage.getAllKeys()).filter(k => k.startsWith(prefix(owner)));
  return (await Promise.all(keys.map(k => storage.getJSON(k)))).filter(Boolean)
    .sort((a,b) => a.created - b.created);
}
export async function discard(owner, id) {
  await storage.remove(prefix(owner) + id);
  notify();
}
export async function enqueue(owner, kind, body, playlist) {
  if (!owner) throw new Error('Inicia sesión para guardar una operación pendiente.');
  if (kind === 'share' && new TextEncoder().encode(body.payload).length > 180 * 1024)
    throw new Error('La playlist supera los 180 KB. Puedes enviarla como ZIP.');
  const source = playlist?.id || playlist?._id;
  if (kind === 'share' && (!source || playlist.localOwnerId !== owner || !playlist.shareable))
    throw new Error('Comprueba el permiso para compartir esta playlist.');
  const previous = (await pending(owner)).find(job => job.kind === kind && (source
    ? job.source === source : job.body.messageId === body.messageId));
  if (previous) return previous.id;
  const id = randomUUID();
  await storage.setJSON(prefix(owner) + id, {id, kind, body, source, version: playlist?.updatedAt, created: Date.now()});
  notify();
  return id;
}
export function flush(owner, token) {
  if (!owner || !token || globalThis.navigator?.onLine === false) return Promise.resolve();
  if (running.has(owner)) return running.get(owner);
  const task = drain(owner, token).finally(() => running.delete(owner));
  running.set(owner, task);
  return task;
}
async function drain(owner, token) {
  for (const job of await pending(owner)) {
    const key = prefix(owner) + job.id;
    if (job.error) continue;
    let reason = '';
    if (Date.now() - job.created > 86400000) reason = 'Han pasado 24 h. Vuelve a solicitar el envío.';
    if (!reason && job.kind === 'share') {
      const row = await repo.get(job.source);
      if (!row?.shareable || row.localOwnerId !== owner || row.updatedAt !== job.version)
        reason = 'La lista cambió o dejó de ser compartible. Descarta este envío y revisa la lista.';
    }
    if (!await storage.getJSON(key)) continue;
    if (!reason) {
      try {
        if (job.kind === 'share') {
          await nodeChatApi.sharePlaylist(token, {...job.body, requestId: job.id});
        } else {
          await nodeChatApi.confirmPlaylistDownload(token, job.body);
        }
      } catch (e) {
        if (!e.status || e.status === 401 || e.status === 408 || e.status === 429 || e.status >= 500) break;
        reason = e.message || 'El servidor rechazó la operación.';
      }
    }
    if (reason) {
      if (await storage.getJSON(key)) await storage.setJSON(key, {...job, error:reason});
    } else await storage.remove(key);
    notify();
  }
}
