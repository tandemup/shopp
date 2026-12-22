// services/scannerHistory.js

import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { normalizeScannedProduct } from "@/src/utils/scannedProductModel";

/* -------------------------------------------------
   Storage key
-------------------------------------------------- */

const SCANNER_HISTORY_KEY = "scanner_history_v1";

/* -------------------------------------------------
   Storage helpers
-------------------------------------------------- */

/*
 * En navegador usamos localStorage.
 * En Android e iOS usamos AsyncStorage.
 *
 * Los accesos web están protegidos porque localStorage puede
 * no estar disponible en ciertos contextos restringidos.
 */
async function getItem(key) {
  if (Platform.OS === "web") {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(key);
  }

  return AsyncStorage.getItem(key);
}

async function setItem(key, value) {
  if (Platform.OS === "web") {
    window.localStorage.setItem(key, value);
    return;
  }

  await AsyncStorage.setItem(key, value);
}

async function removeItem(key) {
  if (Platform.OS === "web") {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }

    try {
      window.localStorage.removeItem(key);
    } catch (error) {
      console.log("Error removing item from web localStorage:", error);
    }

    return;
  }

  await AsyncStorage.removeItem(key);
}

/* -------------------------------------------------
   Helpers
-------------------------------------------------- */

function normalizeBarcode(barcode) {
  return String(barcode || "")
    .replace(/\D/g, "")
    .trim();
}

function normalizeHistoryItem(item) {
  const safeItem = item && typeof item === "object" ? item : {};

  const barcode = normalizeBarcode(safeItem.barcode);

  if (!barcode) {
    return null;
  }

  const now = new Date().toISOString();

  return {
    id: safeItem.id || barcode,
    barcode,

    name: safeItem.name || "",
    brand: safeItem.brand || "",
    url: safeItem.url || "",
    imageUrl: safeItem.imageUrl || "",
    thumbnailUri: safeItem.thumbnailUri || null,
    notes: safeItem.notes || "",

    source: safeItem.source || "scanner",
    lookupSource: safeItem.lookupSource || null,

    scannedAt: safeItem.scannedAt || now,
    updatedAt: safeItem.updatedAt || now,

    scanCount: Number(safeItem.scanCount ?? 1),

    ...normalizeScannedProduct(safeItem, barcode),

    /*
     * Reaplicamos los campos esenciales después del spread para
     * evitar guardar valores inválidos procedentes del almacenamiento.
     */
    id: safeItem.id || barcode,
    barcode,
    scanCount: Number(safeItem.scanCount ?? 1),
  };
}

function normalizeHistory(items) {
  if (!Array.isArray(items)) {
    return [];
  }

  return items.map(normalizeHistoryItem).filter(Boolean);
}

/* -------------------------------------------------
   Read one scanned entry
-------------------------------------------------- */

export async function getScannedEntryByBarcode(barcode) {
  const cleanBarcode = normalizeBarcode(barcode);

  if (!cleanBarcode) {
    return null;
  }

  const all = await getScannedHistory();

  return (
    all.find((item) => {
      return normalizeBarcode(item.barcode) === cleanBarcode;
    }) || null
  );
}

/* -------------------------------------------------
   Read complete history
-------------------------------------------------- */

export async function getScannedHistory({ strict = false } = {}) {
  try {
    const raw = await getItem(SCANNER_HISTORY_KEY);

    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (strict && !Array.isArray(parsed)) throw new Error("Historial de escaneos no válido.");

    return normalizeHistory(parsed);
  } catch (error) {
    if (strict) throw error;
    console.log("Error reading scanned history:", error);

    return [];
  }
}

/* -------------------------------------------------
   Save complete history
-------------------------------------------------- */

export async function saveScannedHistory(items) {
  try {
    const safeItems = normalizeHistory(items);

    await setItem(SCANNER_HISTORY_KEY, JSON.stringify(safeItems));

    return safeItems;
  } catch (error) {
    console.log("Error saving scanned history:", error);

    return [];
  }
}

/*
 * Mezcla registros remotos en el historial local sin perder cambios locales.
 * El registro con la fecha de actualización más reciente gana; el contador
 * de escaneos siempre conserva el valor mayor.
 */
export async function mergeScannedHistory(items) {
  const localItems = await getScannedHistory();
  const byBarcode = new Map();

  for (const item of localItems) {
    const normalized = normalizeHistoryItem(item);
    if (normalized) byBarcode.set(normalized.barcode, normalized);
  }

  for (const item of Array.isArray(items) ? items : []) {
    const normalized = normalizeHistoryItem(item);
    if (!normalized) continue;

    const local = byBarcode.get(normalized.barcode);
    if (!local) {
      byBarcode.set(normalized.barcode, normalized);
      continue;
    }

    const localTime = Date.parse(local.updatedAt || local.scannedAt || "") || 0;
    const remoteTime =
      Date.parse(normalized.updatedAt || normalized.scannedAt || "") || 0;
    const newest = remoteTime >= localTime ? normalized : local;
    const oldest = newest === normalized ? local : normalized;

    byBarcode.set(
      normalized.barcode,
      normalizeHistoryItem({
        ...oldest,
        ...newest,
        scanCount: Math.max(
          Number(local.scanCount || 1),
          Number(normalized.scanCount || 1),
        ),
      }),
    );
  }

  return saveScannedHistory(Array.from(byBarcode.values()));
}

// Escribe el lote completo una vez y conserva los campos ausentes del JSON.
export async function importScannedHistory(entries) {
  if (!entries.length) return;
  const history = await getScannedHistory({ strict: true });
  const byBarcode = new Map(history.map((item) => [item.barcode, item]));
  for (const entry of entries) {
    const previous = byBarcode.get(entry.barcode);
    byBarcode.set(entry.barcode, normalizeHistoryItem({
      ...previous,
      ...entry,
      scannedAt: previous?.scannedAt || entry.scannedAt || entry.updatedAt,
      scanCount: Math.max(previous?.scanCount || 1, entry.scanCount),
    }));
  }
  await setItem(SCANNER_HISTORY_KEY, JSON.stringify([...byBarcode.values()]));
}

/* -------------------------------------------------
   Create or update without increasing scan count
-------------------------------------------------- */

export async function updateScannedEntry(barcode, patch = {}) {
  const cleanBarcode = normalizeBarcode(barcode);

  if (!cleanBarcode) {
    return null;
  }

  const all = await getScannedHistory();
  const now = new Date().toISOString();

  const index = all.findIndex((item) => {
    return normalizeBarcode(item.barcode) === cleanBarcode;
  });

  let nextItem;

  if (index >= 0) {
    const previous = all[index];

    nextItem = normalizeHistoryItem({
      ...previous,
      ...patch,

      id: previous.id || cleanBarcode,
      barcode: cleanBarcode,

      source: patch.source ?? previous.source ?? "scanner",

      scannedAt: previous.scannedAt ?? patch.scannedAt ?? now,

      updatedAt: patch.updatedAt ?? now,

      scanCount: Number(previous.scanCount ?? 1),
    });

    all[index] = nextItem;
  } else {
    nextItem = normalizeHistoryItem({
      id: cleanBarcode,
      barcode: cleanBarcode,

      name: "",
      brand: "",
      url: "",
      imageUrl: "",
      thumbnailUri: null,
      notes: "",

      source: "scanner",
      lookupSource: null,

      scannedAt: now,
      updatedAt: now,

      scanCount: 1,

      ...patch,
    });

    all.unshift(nextItem);
  }

  await saveScannedHistory(all);

  return nextItem;
}

/* -------------------------------------------------
   Create or update after a scanner reading
-------------------------------------------------- */

export async function saveScannedEntry(barcode, patch = {}) {
  const cleanBarcode = normalizeBarcode(barcode);

  if (!cleanBarcode) {
    return null;
  }

  const all = await getScannedHistory();
  const now = new Date().toISOString();

  const index = all.findIndex((item) => {
    return normalizeBarcode(item.barcode) === cleanBarcode;
  });

  let nextItem;

  if (index >= 0) {
    const previous = all[index];

    nextItem = normalizeHistoryItem({
      ...previous,
      ...patch,

      id: previous.id || cleanBarcode,
      barcode: cleanBarcode,

      source: patch.source ?? previous.source ?? "scanner",

      scannedAt: previous.scannedAt ?? patch.scannedAt ?? now,

      updatedAt: now,

      scanCount: Number(previous.scanCount ?? 0) + 1,
    });

    all[index] = nextItem;
  } else {
    nextItem = normalizeHistoryItem({
      id: cleanBarcode,
      barcode: cleanBarcode,

      name: "",
      brand: "",
      url: "",
      imageUrl: "",
      thumbnailUri: null,
      notes: "",

      source: "scanner",
      lookupSource: null,

      scannedAt: now,
      updatedAt: now,

      scanCount: 1,

      ...patch,
    });

    all.unshift(nextItem);
  }

  await saveScannedHistory(all);

  return nextItem;
}

/* -------------------------------------------------
   Remove one scanned item
-------------------------------------------------- */

export async function removeScannedItem(barcode) {
  const cleanBarcode = normalizeBarcode(barcode);

  if (!cleanBarcode) {
    return getScannedHistory();
  }

  const all = await getScannedHistory();

  const next = all.filter((item) => {
    return normalizeBarcode(item.barcode) !== cleanBarcode;
  });

  await saveScannedHistory(next);

  return next;
}

/* -------------------------------------------------
   Clear complete history
-------------------------------------------------- */

export async function clearScannedHistory() {
  try {
    await removeItem(SCANNER_HISTORY_KEY);

    return [];
  } catch (error) {
    console.log("Error clearing scanned history:", error);

    return [];
  }
}
