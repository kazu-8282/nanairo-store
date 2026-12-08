// 集計・税・ペース・スタンプの計算。画面にも保存にも依存しない。
// ym は 'YYYY-MM'、日付は 'YYYY-MM-DD'、金額は税込の円（整数）。

const STAMPS = ['🐰', '🌸', '⭐', '🐱', '🍀', '🎀'];
const DAY_MS = 86400000;

const pad = (n) => String(n).padStart(2, '0');
const toTime = (date) => Date.parse(date + 'T00:00:00Z');
const inMonth = (receipts, ym) => receipts.filter((r) => r.date.startsWith(ym + '-'));
const byTotalDesc = (a, b) => b.total - a.total;

export function daysInMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function parseAmount(text) {
  const s = String(text ?? '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，、\s円¥￥]/g, '');
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function addTax(amount, ratePercent) {
  return Math.floor((amount * (100 + ratePercent)) / 100);
}

export function receiptTotal(receipt) {
  return receipt.items.reduce((sum, it) => sum + it.amount, 0);
}

export function dayTotals(receipts, ym) {
  const out = {};
  for (const r of inMonth(receipts, ym)) {
    const d = (out[r.date] ??= { total: 0, stores: [] });
    d.total += receiptTotal(r);
    if (!d.stores.includes(r.store)) d.stores.push(r.store);
  }
  return out;
}

export function dailyTable(receipts, ym, categories) {
  const zero = () => Object.fromEntries(categories.map((c) => [c.id, 0]));
  const rows = [];
  const byDate = {};
  for (let d = 1; d <= daysInMonth(ym); d++) {
    const row = { date: `${ym}-${pad(d)}`, cells: zero(), total: 0 };
    rows.push(row);
    byDate[row.date] = row;
  }
  const totals = zero();
  let grand = 0;
  for (const r of inMonth(receipts, ym)) {
    const row = byDate[r.date];
    if (!row) continue;
    for (const it of r.items) {
      if (it.categoryId in totals) {
        row.cells[it.categoryId] += it.amount;
        totals[it.categoryId] += it.amount;
      }
      row.total += it.amount;
      grand += it.amount;
    }
  }
  return { rows, totals, grand };
}

export function monthSummary(receipts, ym, categories) {
  const groups = new Map(categories.map((c) => [c.id, { categoryId: c.id, name: c.name, total: 0, items: new Map() }]));
  for (const r of inMonth(receipts, ym)) {
    for (const it of r.items) {
      const g = groups.get(it.categoryId);
      if (!g) continue;
      const name = it.name || 'まとめ';
      g.total += it.amount;
      g.items.set(name, (g.items.get(name) ?? 0) + it.amount);
    }
  }
  return [...groups.values()]
    .filter((g) => g.total > 0)
    .map((g) => ({ ...g, items: [...g.items].map(([name, total]) => ({ name, total })).sort(byTotalDesc) }))
    .sort(byTotalDesc);
}

export function storeSummary(receipts, ym) {
  const stores = new Map();
  for (const r of inMonth(receipts, ym)) {
    const s = stores.get(r.store) ?? { store: r.store, total: 0, visits: 0 };
    s.total += receiptTotal(r);
    s.visits += 1;
    stores.set(r.store, s);
  }
  return [...stores.values()].sort(byTotalDesc);
}

export function paceList(receipts) {
  const dates = new Map();
  for (const r of receipts) {
    for (const it of r.items) {
      if (!it.name) continue;
      if (!dates.has(it.name)) dates.set(it.name, new Set());
      dates.get(it.name).add(r.date);
    }
  }
  const out = [];
  for (const [name, set] of dates) {
    if (set.size < 3) continue;
    const sorted = [...set].sort();
    const first = sorted[0];
    const lastDate = sorted[sorted.length - 1];
    const span = (toTime(lastDate) - toTime(first)) / DAY_MS;
    out.push({ name, intervalDays: Math.round(span / (sorted.length - 1)), lastDate, count: sorted.length });
  }
  return out.sort((a, b) => (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0));
}

export function noMoneyDays(receipts, ym, today) {
  if (receipts.length === 0) return [];
  const first = receipts.reduce((min, r) => (r.date < min ? r.date : min), receipts[0].date);
  const spent = new Set(receipts.map((r) => r.date));
  const out = [];
  for (let d = 1; d <= daysInMonth(ym); d++) {
    const date = `${ym}-${pad(d)}`;
    if (date >= first && date < today && !spent.has(date)) out.push(date);
  }
  return out;
}

export function stampFor(date) {
  return STAMPS[Number(date.slice(8, 10)) % STAMPS.length];
}

export function suggestItems(receipts, text) {
  const q = (text ?? '').trim();
  const seen = new Set();
  const out = [];
  const newestFirst = [...receipts].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const r of newestFirst) {
    for (const it of r.items) {
      if (!it.name || seen.has(it.name) || !it.name.includes(q)) continue;
      seen.add(it.name);
      out.push({ name: it.name, categoryId: it.categoryId });
      if (out.length === 8) return out;
    }
  }
  return out;
}
