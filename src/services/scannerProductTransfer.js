export const SCANNER_PRODUCT_FORMAT = "shopp-scanner-products";

const textFields = [
  "name", "brand", "url", "productUrl", "imageUrl", "thumbnailUri",
  "productType", "category", "subcategory", "notes", "source", "lookupSource", "dataSource",
];

export function prepareScannerImport(entries) {
  const byBarcode = new Map();
  entries.forEach((entry, index) => {
    const barcode = typeof entry?.barcode === "string" || Number.isSafeInteger(entry?.barcode)
      ? String(entry.barcode).trim()
      : "";
    if (!/^\d{1,64}$/.test(barcode)) {
      throw new Error(`Código de barras no válido en el producto ${index + 1}.`);
    }

    for (const field of textFields) {
      if (entry[field] != null && typeof entry[field] !== "string") {
        throw new Error(`El campo ${field} del producto ${barcode} debe ser texto.`);
      }
    }
    const scanCount = Number(entry.scanCount ?? 1);
    if (!Number.isInteger(scanCount) || scanCount < 1 || scanCount > 2147483647) {
      throw new Error(`Número de escaneos no válido para ${barcode}.`);
    }

    const previous = byBarcode.get(barcode);
    const patch = { ...previous, ...entry, id: barcode, barcode };
    patch.scanCount = Math.max(previous?.scanCount ?? 1, scanCount);
    if (entry.url !== undefined || entry.productUrl !== undefined) {
      patch.url = entry.url ?? entry.productUrl ?? "";
      patch.productUrl = entry.productUrl ?? entry.url ?? "";
    }
    byBarcode.set(barcode, patch);
  });
  return [...byBarcode.values()];
}

export function combineScannerProducts(local, remote) {
  const byBarcode = new Map(remote.map((item) => [item.barcode, item]));
  const time = (entry) => Date.parse(entry.updatedAt || entry.scannedAt) || 0;
  for (const item of local) {
    const other = byBarcode.get(item.barcode);
    if (!other) {
      byBarcode.set(item.barcode, item);
      continue;
    }
    const merged = time(item) > time(other) ? { ...other, ...item } : { ...item, ...other };
    merged.scanCount = Math.max(item.scanCount || 1, other.scanCount || 1);
    byBarcode.set(item.barcode, merged);
  }
  return [...byBarcode.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}
