// Adaptar únicamente formatos conocidos. El importador de cada pantalla valida los registros.
export function parseTransfer(text) {
  let p;
  try { p = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new Error("JSON no válido. Comprueba que el fichero esté completo."); }
  if (p?.version !== 1 || p.format) return p;
  if (p.type === "shopp-scanned-history" && Array.isArray(p.items)) {
    return { format: "shopp-scanner-products", version: 1, data: { products: p.items } };
  }
  if (p.type === "shopp-library-backup" && Array.isArray(p.folders) && Array.isArray(p.links)) {
    const keys = new Map(p.folders.filter(f => f?._id).map(f => [String(f._id), f.key || String(f._id)]));
    const folders = p.folders.map(f => ({
      ...f, key: f.key || keys.get(String(f._id)), parentKey: f.parentKey || keys.get(String(f.parentFolderId)) || null,
    }));
    const links = p.links.filter(l => l?.status !== "archived").map(l => ({
      ...l, folderKey: l.folderKey || keys.get(String(l.folderId)),
    }));
    return { format: p.type, version: 1, data: { folders, links } };
  }
  return p;
}

export function readShoppingBackup(p) {
  if (p?.app !== "Shopp" || p.version !== 1) throw new Error("Se necesita una copia Shopp versión 1.");
  const partial = p.type !== "user-data-export";
  let data;
  if (!partial) data = p.data;
  else if (["shopp-shopping-lists", "shopp-archived-lists", "shopp-purchase-history"].includes(p.type)) {
    data = {
      shoppingLists: p.type === "shopp-shopping-lists" ? p.shoppingLists : [],
      archivedLists: p.type === "shopp-shopping-lists" ? [] : p.archivedLists,
      purchaseHistory: p.type === "shopp-purchase-history" ? p.purchaseHistory : [],
      scanHistory: [],
    };
  }
  if (!data || !["shoppingLists", "archivedLists", "scanHistory", "purchaseHistory"].every(k => Array.isArray(data[k]))) {
    throw new Error("La copia no contiene los datos de compra necesarios.");
  }
  const ids = new Set();
  for (const list of [...data.shoppingLists, ...data.archivedLists]) {
    if (!list?.id || ids.has(String(list.id)) || !Array.isArray(list.items) ||
        list.items.some(item => !item || typeof item !== "object" || Array.isArray(item))) {
      throw new Error("Lista incorrecta o identificador duplicado.");
    }
    ids.add(String(list.id));
  }
  return { data, partial };
}
