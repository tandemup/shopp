import { nodeProductsApi } from "@/src/api/providers/node/products";
import { nodeScanHistoryApi } from "@/src/api/providers/node/scanHistory";
import { getScannedEntryByBarcode } from "@/src/services/scannerHistory";
import { normalizeBarcode } from "@/src/utils/barcodeNormalization";
import { normalizeScannedProduct } from "@/src/utils/scannedProductModel";
import { buildSearchEngineUrl } from "@/src/constants/searchEngines";
import { buildUnifiedProductLookupPrompt } from "@/src/utils/productLookupPrompts";
import { openExternalUrl } from "@/src/utils/openExternalUrl";

export const SCAN_PRODUCT_FIELDS = [
  ["name", "Nombre"], ["brand", "Marca"], ["productType", "Tipo"],
  ["category", "Categoría"], ["subcategory", "Subcategoría"],
  ["url", "Enlace del producto"], ["imageUrl", "URL de la imagen"], ["notes", "Notas"],
];

async function findProduct(request) {
  try {
    return await request();
  } catch (error) {
    if (error.status === 404 && error.code === "not_found") return null;
    throw error;
  }
}

export async function lookupNodeScannerProduct(accessToken, barcode) {
  const local = await getScannedEntryByBarcode(barcode);
  const localProduct = normalizeScannedProduct(local, barcode);
  if (localProduct.name) return { product: localProduct, source: "device" };

  const responses = await Promise.allSettled([
    findProduct(() => nodeScanHistoryApi.getByBarcode(accessToken, barcode)),
    findProduct(() => nodeProductsApi.getByBarcode(accessToken, barcode)),
  ]);
  const [history, catalog] = responses.map((response) =>
    normalizeScannedProduct(response.status === "fulfilled" ? response.value : null, barcode)
  );
  const product = { barcode };
  for (const [field] of SCAN_PRODUCT_FIELDS) {
    product[field] = localProduct[field] || history[field] || catalog[field] || "";
  }
  product.thumbnailUri = local?.thumbnailUri || history.thumbnailUri || catalog.thumbnailUri;

  return {
    product,
    source: history.name ? "history" : catalog.name ? "catalog" : null,
    error: responses.some((response) => response.status === "rejected"),
  };
}

export function searchScannedProductWithAi(barcode, productType) {
  const prompt = buildUnifiedProductLookupPrompt(barcode, productType || undefined);
  return openExternalUrl(buildSearchEngineUrl("google_ai", prompt));
}

export function parseScannedProductAnswer(value, barcode) {
  const input = value.trim();
  const fenced = input.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const data = JSON.parse(fenced ? fenced[1] : input);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Pega un objeto JSON de Google Modo IA.");
  }
  if (normalizeBarcode(data.barcode) !== barcode) {
    throw new Error("La respuesta no corresponde al código escaneado.");
  }
  if (["not_found", "invalid_barcode"].includes(data.status)) {
    throw new Error("Google no pudo identificar este producto.");
  }
  const normalized = normalizeScannedProduct({
    ...data,
    name: data.name || data.title,
    brand: data.brand || data.manufacturer || data.publisher,
  }, barcode);
  return Object.fromEntries(SCAN_PRODUCT_FIELDS
    .filter(([field]) => field !== "notes" && typeof normalized[field] === "string" && normalized[field].trim())
    .map(([field]) => [field, normalized[field]]));
}
