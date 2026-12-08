import { Image, Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import { digestStringAsync, CryptoDigestAlgorithm } from "expo-crypto";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { storage } from "@/src/storage/storage";

const MAX_SIDE = 500;
const pendingImages = new Map();

export function scannerImageResize(width, height) {
  if (!(width > 0 && height > 0)) throw new Error("Dimensiones de imagen no válidas.");
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

async function makeThumbnail(uri) {
  const size = await new Promise((resolve, reject) => {
    const result = Image.getSize(uri, (width, height) => resolve({ width, height }), reject);
    result?.then?.(resolve, reject);
  });
  return manipulateAsync(uri, [{ resize: scannerImageResize(size.width, size.height) }], {
    format: SaveFormat.JPEG,
    compress: 0.85,
  });
}

async function loadWebThumbnail(url, hash) {
  const key = `@shopping/scanner-card-image-500/${hash}`;
  const cached = await storage.getFile(key).catch(() => null);
  if (cached?.blob instanceof Blob) return cached.blob;

  const response = await fetch(url, { credentials: "omit" });
  if (!response.ok) throw new Error("No se pudo descargar la imagen.");
  const source = URL.createObjectURL(await response.blob());
  let thumbnail;
  try {
    thumbnail = await makeThumbnail(source);
    const result = await fetch(thumbnail.uri);
    const blob = await result.blob();
    await storage.setFile(key, blob, { mimeType: blob.type }).catch(() => {});
    return blob;
  } finally {
    URL.revokeObjectURL(source);
    if (thumbnail?.uri.startsWith("blob:")) URL.revokeObjectURL(thumbnail.uri);
  }
}

async function loadNativeThumbnail(url, hash) {
  if (!FileSystem.cacheDirectory) throw new Error("Caché no disponible.");
  const dir = `${FileSystem.cacheDirectory}shopp-scanner-card-images/`;
  const target = `${dir}${hash}.jpg`;
  if ((await FileSystem.getInfoAsync(target)).exists) return target;

  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const source = `${dir}${hash}.original`;
  let thumbnail;
  try {
    const download = await FileSystem.downloadAsync(url, source);
    if (download.status < 200 || download.status >= 300) {
      throw new Error("No se pudo descargar la imagen.");
    }
    thumbnail = await makeThumbnail(download.uri);
    await FileSystem.moveAsync({ from: thumbnail.uri, to: target });
    return target;
  } finally {
    await FileSystem.deleteAsync(source, { idempotent: true }).catch(() => {});
    if (thumbnail?.uri) {
      await FileSystem.deleteAsync(thumbnail.uri, { idempotent: true }).catch(() => {});
    }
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
