import { apiClient } from "@/src/api/httpClient";
import storage from "./budgetStorage";

const queues = new Map();
function serialize(key, work) {
  const prior = queues.get(key) || Promise.resolve();
  const task = prior.catch(() => {}).then(() =>
    globalThis.navigator?.locks?.request ? globalThis.navigator.locks.request(key, work) : work());
  queues.set(key, task);
  const clear = () => { if (queues.get(key) === task) queues.delete(key); };
  task.then(clear, clear);
  return task;
}

function valid(record) {
  return Number.isSafeInteger(record?.version) && record.version >= 0 &&
    (record.cents === null || (Number.isSafeInteger(record.cents) && record.cents > 0));
}

export function syncBudget({ storageKey, accessToken, currency, change, display }) {
  const key = storageKey + ":sync2";
  return serialize(key, async () => {
    const raw = await storage.getItem(key);
    let local;
    if (raw != null) {
      local = JSON.parse(raw);
      if (!valid(local)) throw new Error("Presupuesto local inválido");
    } else {
      const legacy = Number(await storage.getItem(storageKey));
      const migrate = Number.isSafeInteger(legacy) && legacy > 0;
      local = { cents: migrate ? legacy : null, version: 0, dirty: migrate };
    }

    if (change) {
      local = { ...change, dirty:true };
      await storage.setItem(key, JSON.stringify(local));
    }
    display(local);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let remote;
    try {
      remote = await apiClient.request("api/v1/shopping/budgets/" + encodeURIComponent(currency), {
        accessToken, signal:controller.signal,
        ...(local.dirty ? { method:"PUT", body:{ cents:local.cents, version:local.version } } : {}),
      });
      if (!valid(remote)) throw new Error("Respuesta inválida");
    } catch (error) {
      if (error.status === 409 && valid(error.details)) return { conflict:error.details };
      return { offline:true, status:error.status };
    } finally {
      clearTimeout(timeout);
    }
    await storage.setItem(key, JSON.stringify(remote));
    if (raw == null || local.dirty) await storage.removeItem(storageKey).catch(() => {});
    display(remote);
    return {};
  });
}
