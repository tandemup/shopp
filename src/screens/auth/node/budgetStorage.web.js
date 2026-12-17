import AsyncStorage from "@react-native-async-storage/async-storage";

const storeName = "monthlyBudgets";

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("shopp-shopping-analysis", 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Base de datos bloqueada"));
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

async function transaction(mode, action) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      tx.onabort = () => reject(tx.error || new Error("Operación cancelada"));
      const request = action(store);
      tx.oncomplete = () => resolve(request.result);
    });
  } finally {
    db.close();
  }
}

async function getItem(key) {
  const current = await transaction("readonly", store => store.get(key));
  if (current !== undefined) return current;
  const legacy = await AsyncStorage.getItem(key);
  if (legacy == null) return null;
  const value = await transaction("readwrite", store => {
    // Another tab may have changed the budget while reading the old value.
    const check = store.get(key);
    check.onsuccess = () => {
      if (check.result === undefined) store.put(legacy, key);
    };
    return check;
  });
  await AsyncStorage.removeItem(key).catch(() => {});
  return value === undefined ? legacy : value;
}

async function setItem(key, value) {
  await transaction("readwrite", store => store.put(value, key));
  await AsyncStorage.removeItem(key).catch(() => {});
}

export default {
  getItem,
  setItem,
  // A null marker prevents stale legacy data from restoring a deleted limit.
  removeItem: key => setItem(key, null),
};
