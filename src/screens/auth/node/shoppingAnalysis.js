export const currencyOf = list => (typeof list.currency === "string" ? list.currency : list.currency?.code) || "EUR";
const day = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
const unitOf = i => String(i.unit || i.priceInfo?.unit || "u").trim().toLowerCase();
const keyOf = i => JSON.stringify([String(i.barcode || "").trim() || i.name.trim().toLowerCase(), unitOf(i)]);

export function analyze(lists, currency, months, now, subtotal) {
  const groups = new Map(), pending = new Set(), stores = new Map();
  const start = new Date(now.getFullYear(), now.getMonth() - months + 1, 1);
  const bars = Array.from({ length: months }, (_, n) => ({
    date: new Date(start.getFullYear(), start.getMonth() + n, 1), cents: 0,
  }));
  let total = 0, count = 0, missing = 0, undated = 0;
  for (const list of lists) {
    if (currencyOf(list) !== currency) continue;
    if (!list.archived) {
      for (const item of list.items || []) pending.add(keyOf(item));
      continue;
    }
    const items = (list.items || []).filter(i => i.checked === true);
    if (!items.length) continue;
    const date = new Date(list.archivedAt);
    if (!list.archivedAt || !Number.isFinite(date.getTime())) { undated++; continue; }
    if (date > now) continue;
    const index = (date.getFullYear() - start.getFullYear()) * 12 + date.getMonth() - start.getMonth();
    const bar = bars[index];
    if (bar) count++;
    for (const item of items) {
      const cents = Math.round(subtotal(item) * 100);
      if (bar) {
        if (!cents) missing++;
        bar.cents += cents;
        total += cents;
        stores.set(list.storeId, (stores.get(list.storeId) || 0) + cents);
      }
      const key = keyOf(item);
      if (!groups.has(key)) groups.set(key, []);
      const qty = Number(item.quantity ?? item.priceInfo?.qty ?? 1);
      groups.get(key).push({ date, item, qty, cents, store: list.storeId, price: qty > 0 && cents > 0 ? cents / (100 * qty) : null });
    }
  }
  const products = [];
  for (const [key, history] of groups) {
    history.sort((a,b) => b.date - a.date);
    const latest = history[0];
    const days = [...new Set(history.map(h => day(h.date)))];
    const gaps = days.slice(1).map((d,i) => days[i] - d).sort((a,b) => a-b);
    const mid = Math.floor(gaps.length / 2);
    const interval = gaps.length >= 2 ? Math.round((gaps[mid] + gaps[Math.ceil(gaps.length / 2)-1]) / 2) : null;
    const due = interval == null ? null : days[0] + interval - day(now);
    products.push({ key, history, latest, unit: unitOf(latest.item), interval, due,
      suggest: due != null && due <= 7 && due >= -interval && !pending.has(key) });
  }
  products.sort((a,b) => a.latest.item.name.localeCompare(b.latest.item.name, "es"));
  return { bars, total, count, missing, undated, stores, products };
}

export function draftItems(products) {
  return products.map(({latest, unit}, index) => ({
    id: 'rep-' + Date.now() + '-' + index, name: latest.item.name, checked: false,
    barcode: latest.item.barcode || "", categoryName: latest.item.categoryName || "",
    quantity: latest.qty > 0 ? latest.qty : 1, unit, unitPrice: latest.price ?? 0,
  }));
}

export function parseBudget(input) {
  const match = input.trim().match(/^(\d+)(?:[.,](\d{1,2}))?$/);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function budgetSummary(limit, spent, date) {
  const elapsed = date.getDate();
  const days = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return {
    balance: limit - spent,
    percent: Math.floor(100 * spent / limit),
    forecast: elapsed >= 7 && elapsed < days ? Math.round(spent * days / elapsed) : null,
  };
}
