// 集計・税・ペースの計算と、選べるスタンプの一覧。画面にも保存にも依存しない。
// ym は 'YYYY-MM'、日付は 'YYYY-MM-DD'、金額は税込の円（整数）。

// ノーマネーデーに自分で押せるスタンプ
export const STAMPS = ['🐰', '🌸', '⭐', '🐱', '🍀', '🎀', '💮', '🌷', '🍓', '🐻', '🌈', '👑'];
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

// ---- レシート写真の読み取り ----

// Claude に渡すお願いの文。答えは receiptFromScan で入力用の形に直す。
export function scanPrompt(categories, storeNames, knownNames, today) {
  return [
    'これは日本のお店のレシートの写真です。家計簿に記録するために内容を読み取ってください。',
    '次の形の JSON だけを返してください。説明の文は不要です。',
    '{"store": "お店の名前", "date": "YYYY-MM-DD", "pricesIncludeTax": true, "total": 1234, "items": [{"name": "卵", "category": "食品", "price": 198}]}',
    '',
    '決まり:',
    `- store: お店の名前。次のどれかに当てはまるなら、その書き方を使う: ${storeNames.join('、') || '（なし）'}。支店名は付けない。`,
    `- date: レシートの日付。読み取れなければ ${today}。`,
    '- items: 買った品物を1行ずつ。値引きがある品物は、値引き後の金額を price にする。小計・合計・消費税・お預かり・お釣り・ポイントの行は入れない。',
    '- name: 商品名そのままではなく、「肉」「やさい」「卵」「牛乳」「洗剤」のような短く大まかな名前（20文字まで）。',
    `  次の名前に当てはまるものは、その名前を使う: ${knownNames.join('、') || '（なし）'}。`,
    `- category: 次のどれか1つ: ${categories.map((c) => c.name).join('、')}。`,
    '- price: その品物の金額（円の整数）。レシートに書いてある数字のまま。',
    '- pricesIncludeTax: 品物の金額が税込なら true、税抜（外税で、あとから消費税が足されている）なら false。',
    '- total: 実際に支払った合計金額（税込、円の整数）。',
    '',
    'レシートではない写真や、品物が読み取れない写真なら {"items": []} を返してください。',
  ].join('\n');
}

// 読み取り結果（信用できない値）を、入力画面に入れられる形に直す。品物が1つも読めなければ null。
export function receiptFromScan(raw, categories, today) {
  if (typeof raw !== 'object' || raw === null || !Array.isArray(raw.items)) return null;
  const toYen = (v) => {
    const n = Math.round(Number(v));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  const items = [];
  for (const it of raw.items) {
    if (typeof it !== 'object' || it === null) continue;
    const amount = toYen(it.price);
    if (amount === null) continue;
    items.push({
      name: typeof it.name === 'string' ? it.name.trim().slice(0, 20) : '',
      categoryId: (categories.find((c) => c.name === it.category) ?? categories[0]).id,
      amount,
    });
    if (items.length === 60) break;
  }
  if (items.length === 0) return null;
  const validDate = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) && !Number.isNaN(Date.parse(raw.date));
  return {
    date: validDate ? raw.date : today,
    store: typeof raw.store === 'string' ? raw.store.trim().slice(0, 20) : '',
    taxExclusive: raw.pricesIncludeTax === false,
    total: toYen(raw.total),
    items,
  };
}
