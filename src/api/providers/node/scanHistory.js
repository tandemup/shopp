import { apiClient } from "../../httpClient";

const barcodePath = (barcode) => encodeURIComponent(String(barcode || ""));
const request = (path, accessToken, options = {}) =>
  apiClient.request(path, { ...options, accessToken });

export const nodeScanHistoryApi = Object.freeze({
  async list(accessToken, limit = 100) {
    const result = await request(`api/v1/scans?limit=${encodeURIComponent(limit)}`, accessToken);
    return result.items;
  },
  async listAll(accessToken) {
    const items = [];
    let cursor = "";
    do {
      const result = await request(
        `api/v1/scans?limit=300&afterBarcode=${barcodePath(cursor)}`,
        accessToken,
      );
      if (result.nextBarcode === undefined && result.items.length === 300) {
        throw new Error("El servidor debe actualizarse para exportar todo el historial.");
      }
      items.push(...result.items);
      cursor = result.nextBarcode;
    } while (cursor);
    return items;
  },
  async getByBarcode(accessToken, barcode) {
    const result = await request(`api/v1/scans/${barcodePath(barcode)}`, accessToken);
    return result.item;
  },
  saveCode(accessToken, barcode) {
    return request("api/v1/scans/code", accessToken, {
      method: "POST", body: { barcode, consent: true },
    });
  },
  async save(accessToken, item) {
    const result = await request("api/v1/scans", accessToken, { method: "POST", body: item });
    return result.item;
  },
  async sync(accessToken, item) {
    const result = await request(`api/v1/scans/${barcodePath(item?.barcode)}`, accessToken, { method: "PUT", body: item });
    return result.item;
  },
  remove(accessToken, barcode) {
    return request(`api/v1/scans/${barcodePath(barcode)}`, accessToken, { method: "DELETE" });
  },
  clear(accessToken) {
    return request("api/v1/scans", accessToken, { method: "DELETE" });
  },
});
