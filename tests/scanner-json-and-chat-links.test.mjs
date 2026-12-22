import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadSourceModule } from "./test-loader.mjs";
import { combineScannerProducts, prepareScannerImport, SCANNER_PRODUCT_FORMAT } from "../src/services/scannerProductTransfer.js";
import { extractYouTubeLinks } from "../src/services/urlSafety.js";

test("el JSON del escáner conserva las fichas y los ceros iniciales al restaurarlo", async () => {
  const values = new Map();
  const window = {
    localStorage: {
      getItem: (key) => values.get(key),
      setItem: (key, value) => values.set(key, value),
    },
  };
  const path = new URL("../src/services/scannerHistory.js", import.meta.url);
  const {normalizeBarcode} = await loadSourceModule(new URL("../src/utils/barcodeNormalization.js", import.meta.url), {exports:["normalizeBarcode"]});
  const {normalizeScannedProduct} = await loadSourceModule(new URL("../src/utils/scannedProductModel.js", import.meta.url), {
    replacements: [[/^import .*;$/gm, ""]], globals:{normalizeBarcode}, exports:["normalizeScannedProduct"]
  });
  const history = await loadSourceModule(path, {
    replacements: [[/^import .*;$/gm, ""]],
    globals: { normalizeScannedProduct, window, Platform: { OS: "web" } },
    exports: ["getScannedHistory", "getScannedEntryByBarcode", "importScannedHistory"],
  });
  const utility = await readFile(new URL("../src/screens/auth/node/NodeUtilityScreens.js", import.meta.url), "utf8");
  const transferSource = utility.slice(utility.indexOf("async function readTransfer"), utility.indexOf("function UtilityHeader"));
  const file = {
    barcode: "0012345678905",
    name: "Café",
    brand: "Marca",
    productType: "Alimentos",
    category: "Bebidas",
    subcategory: "Café",
    url: "https://example.test/producto",
    imageUrl: "https://example.test/cafe.png",
    notes: "Tostado natural",
    scanCount: 6,
  };
  let blob;
  const anchor = { click() {}, remove() {} };
  const globals = {
    SCANNER_PRODUCT_FORMAT,
    Platform: { OS: "web" },
    URL: { createObjectURL(value) { blob = value; return "blob:test"; } },
    document: { createElement: () => anchor, body: { appendChild() {} } },
    setTimeout() {},
    DocumentPicker: {
      async getDocumentAsync() {
        return { canceled: false, assets: [{ file: { text: async () => "\uFEFF" + await blob.text() } }] };
      },
    },
  };
  const { readTransfer, exportTransfer } = new Function(
    ...Object.keys(globals), transferSource + "return {readTransfer, exportTransfer};",
  )(...Object.values(globals));

  await history.importScannedHistory(prepareScannerImport([file]));
  const before = await history.getScannedHistory();
  await exportTransfer(SCANNER_PRODUCT_FORMAT, "products", before);
  assert.equal(anchor.download, "shopp-scanner-products.json");
  values.clear();

  const entries = await readTransfer(SCANNER_PRODUCT_FORMAT, "products");
  await history.importScannedHistory(prepareScannerImport(entries));
  assert.deepEqual(await history.getScannedHistory(), before);
  const restored = await history.getScannedEntryByBarcode(file.barcode);
  for (const [field, value] of Object.entries(file)) assert.equal(restored[field], value);

  await history.importScannedHistory(prepareScannerImport([
    { barcode: file.barcode, name: "Café molido" },
    { barcode: file.barcode, notes: "250 g" },
  ]));
  const merged = await history.getScannedHistory();
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, "Café molido");
  assert.equal(merged[0].notes, "250 g");
  assert.equal(merged[0].brand, "Marca");
  assert.equal(merged[0].scanCount, 6);
  assert.throws(() => prepareScannerImport([file, { barcode: "mal-123" }]), /Código de barras/);
  assert.deepEqual(await history.getScannedHistory(), merged);
});

test("la API del escáner trae más de 300 productos en páginas y combina por código", async () => {
  const calls = [];
  const barcode = (index) => String(index).padStart(13, "0");
  const remote = Array.from({ length: 301 }, (_, index) => ({ barcode: barcode(index), scanCount: 4 }));
  const { nodeScanHistoryApi } = await loadSourceModule(
    new URL("../src/api/providers/node/scanHistory.js", import.meta.url),
    {
      replacements: [[/^import .*;$/gm, ""]],
      globals: { apiClient: { request: async (path, options) => {
        assert.equal(options.accessToken, "session");
        const query = new URL(path, "https://example.test").searchParams;
        const cursor = query.get("afterBarcode");
        calls.push(cursor);
        return cursor === ""
          ? { items: remote.slice(0, 300), nextBarcode: barcode(299) }
          : { items: remote.slice(300), nextBarcode: null };
      } } },
      exports: ["nodeScanHistoryApi"],
    },
  );
  const items = await nodeScanHistoryApi.listAll("session");
  assert.deepEqual(calls, ["", barcode(299)]);
  assert.deepEqual(items, remote);
  const result = combineScannerProducts([{ barcode: barcode(300), name: "Café", scanCount: 1 }], items);
  assert.equal(result.length, 301);
  assert.deepEqual(result.find((item) => item.barcode === barcode(300)), {
    barcode: barcode(300), name: "Café", scanCount: 4,
  });
});

test("el chat detecta vídeos, álbumes y playlists de YouTube sin abrir dominios ajenos", () => {
  const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const album = "https://www.youtube.com/playlist?list=OLAK5uy_12345";
  assert.deepEqual(extractYouTubeLinks(
    "Escucha https://youtu.be/dQw4w9WgXcQ?si=123 y https://music.youtube.com/playlist?list=OLAK5uy_12345, " +
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ y https://youtube.com.example.test/watch?v=dQw4w9WgXcQ",
  ).map((link) => link.playableUrl), [video, album]);
  assert.equal(extractYouTubeLinks("youtu.be/dQw4w9WgXcQ")[0].playableUrl, video);
  assert.deepEqual(extractYouTubeLinks("https://www.youtube.com/watch?v=123"), []);
});
