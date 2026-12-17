import { Image, Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import { digestStringAsync, CryptoDigestAlgorithm } from "expo-crypto";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { storage } from "@/src/storage/storage";

// Version the cache so that a previously cached 500 px image doesn't hide
// a higher-resolution source. Keep old entries as a fallback when offline.
const MAX_SIDE = 1024;
const WEB_PREFIX = "@shopping/scanner-card-image-1024/";
const OLD_WEB_PREFIX = "@shopping/scanner-card-image-500/";
const MAX_DOWNLOADS = 4;
const pendingImages = new Map();
const waiting = [];
let activeDownloads = 0;

export function scannerImageResize(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || !(width > 0 && height > 0)) {
    throw new Error("Dimensiones de imagen no válidas.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function pumpDownloads() {
  while (activeDownloads < MAX_DOWNLOADS && waiting.length) {
    const { task, resolve, reject } = waiting.shift();
    activeDownloads += 1;
    Promise.resolve().then(task).then(resolve, reject).finally(() => {
      activeDownloads -= 1;
      pumpDownloads();
    });
  }
}

function queueDownload(task) {
  return new Promise((resolve, reject) => {
    waiting.push({ task, resolve, reject });
    pumpDownloads();
  });
}

function getSize(uri) {
  return new Promise((resolve, reject) => {
    const result = Image.getSize(uri, (width, height) => resolve({ width, height }), reject);
    result?.then?.(resolve, reject);
  });
}

async function makeThumbnail(uri, size) {
  const sourceSize = size || await getSize(uri);
  const resized = scannerImageResize(sourceSize.width, sourceSize.height);
  // Only constrain the longest dimension; the image manipulator calculates
  // the other dimension proportionally. Never upscale a small original.
  const actions = Math.max(sourceSize.width, sourceSize.height) > MAX_SIDE
    ? [{ resize: sourceSize.width >= sourceSize.height ? { width: resized.width } : { height: resized.height } }]
    : [];
  return manipulateAsync(uri, actions, {
    format: SaveFormat.JPEG,
    compress: 0.92,
  });
}

async function fetchImage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { credentials: "omit", signal: controller.signal });
    if (!response.ok) throw new Error("No se pudo descargar la imagen.");
    const blob = await response.blob();
    if (!blob.size) throw new Error("La imagen está vacía.");
    return blob;
  } finally {
    clearTimeout(timer);
  }
}

async function loadWebThumbnail(url, hash) {
  const key = WEB_PREFIX + hash;
  const cached = await storage.getFile(key).catch(() => null);
  if (cached?.blob instanceof Blob && cached.blob.size) return cached.blob;

  try {
    return await queueDownload(async () => {
      const original = await fetchImage(url);
      const source = URL.createObjectURL(original);
      let thumbnail;
      try {
        const size = await getSize(source);
        scannerImageResize(size.width, size.height); // validate original
        // Preserve the original pixels, encoding and transparency when
        // the source already fits and is a common raster image.
        let blob = original;
        if (Math.max(size.width, size.height) > MAX_SIDE ||
            !/^image\/(jpeg|png|webp)$/i.test(original.type)) {
          thumbnail = await makeThumbnail(source, size);
          const result = await fetch(thumbnail.uri);
          if (!result.ok) throw new Error("No se pudo preparar la imagen.");
          blob = await result.blob();
          if (!blob.size) throw new Error("La imagen generada está vacía.");
        }
        await storage.setFile(key, blob, { mimeType: blob.type }).catch(() => {});
        return blob;
      } finally {
        URL.revokeObjectURL(source);
        if (thumbnail?.uri.startsWith("blob:") && thumbnail.uri !== source) URL.revokeObjectURL(thumbnail.uri);
      }
    });
  } catch (error) {
    const old = await storage.getFile(OLD_WEB_PREFIX + hash).catch(() => null);
    if (old?.blob instanceof Blob && old.blob.size) return old.blob;
    throw error;
  }
}

async function loadNativeThumbnail(url, hash) {
  if (!FileSystem.cacheDirectory) throw new Error("Caché no disponible.");
  const dir = `${FileSystem.cacheDirectory}shopp-scanner-card-images-1024/`;
  const target = `${dir}${hash}.jpg`;
  const cached = await FileSystem.getInfoAsync(target);
  if (cached.exists && !cached.isDirectory && cached.size > 0) return target;

  try {
    return await queueDownload(async () => {
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      const source = `${dir}${hash}.original`;
      let thumbnail;
      try {
        const download = await FileSystem.downloadAsync(url, source);
        if (download.status < 200 || download.status >= 300) {
          throw new Error("No se pudo descargar la imagen.");
        }
        thumbnail = await makeThumbnail(download.uri);
        await FileSystem.deleteAsync(target, { idempotent: true });
        await FileSystem.moveAsync({ from: thumbnail.uri, to: target });
        return target;
      } finally {
        await FileSystem.deleteAsync(source, { idempotent: true }).catch(() => {});
        if (thumbnail?.uri && thumbnail.uri !== target) {
          await FileSystem.deleteAsync(thumbnail.uri, { idempotent: true }).catch(() => {});
        }
      }
    });
  } catch (error) {
    const old = `${FileSystem.cacheDirectory}shopp-scanner-card-images/${hash}.jpg`;
    const info = await FileSystem.getInfoAsync(old).catch(() => null);
    if (info?.exists && !info.isDirectory && info.size > 0) return old;
    throw error;
  }
}

export function getScannerCardThumbnail(url) {
  const existing = pendingImages.get(url);
  if (existing) return existing;

  const pending = digestStringAsync(CryptoDigestAlgorithm.SHA256, url)
    .then((hash) => Platform.OS === "web" ? loadWebThumbnail(url, hash) : loadNativeThumbnail(url, hash))
    .finally(() => pendingImages.delete(url));
  pendingImages.set(url, pending);
  return pending;
}
