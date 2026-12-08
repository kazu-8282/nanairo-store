// 初期データ、端末内への読み書き、バックアップの検証。

export const STORAGE_KEY = 'kakeibo-data-v1';

export function defaultData() {
  return {
    version: 1,
    categories: [
      { id: 'food', name: '食品', taxRate: 8 },
      { id: 'daily', name: '生活雑貨', taxRate: 10 },
      { id: 'medical', name: '医療費', taxRate: 10 },
      { id: 'gas', name: 'ガソリン代', taxRate: 10 },
      { id: 'special', name: '特別費', taxRate: 10 },
    ],
    stores: [
      { name: 'ハローズ', taxExclusive: false },
      { name: 'レディ', taxExclusive: false },
    ],
    receipts: [],
  };
}

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.length > 0;
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

function checkShape(d) {
  if (!isObj(d) || d.version !== 1) return 'この家計簿のバックアップではありません';
  if (![d.categories, d.stores, d.receipts].every(Array.isArray)) return 'データの形が違います';
  for (const c of d.categories) {
    if (!isObj(c) || !isText(c.id) || !isText(c.name) || !Number.isFinite(c.taxRate) || c.taxRate < 0) return '分類のデータが違います';
  }
  for (const s of d.stores) {
    if (!isObj(s) || !isText(s.name) || typeof s.taxExclusive !== 'boolean') return 'お店のデータが違います';
  }
  const catIds = new Set(d.categories.map((c) => c.id));
  for (const r of d.receipts) {
    if (!isObj(r) || !isText(r.id) || !isDate(r.date) || !isText(r.store) || !Array.isArray(r.items)) return 'レシートのデータが違います';
    for (const it of r.items) {
      if (!isObj(it) || typeof it.name !== 'string' || !catIds.has(it.categoryId) || !Number.isSafeInteger(it.amount) || it.amount <= 0) {
        return '品物のデータが違います';
      }
    }
  }
  return null;
}

export function validateBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'ファイルを読めませんでした' };
  }
  const error = checkShape(data);
  return error ? { ok: false, error } : { ok: true, data };
}

export function load(storage = localStorage) {
  const text = storage.getItem(STORAGE_KEY);
  if (text === null) return defaultData();
  const res = validateBackup(text);
  return res.ok ? res.data : defaultData();
}

export function save(data, storage = localStorage) {
  storage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function exportText(data) {
  return JSON.stringify(data, null, 2);
}

let counter = 0;
export function newId(prefix) {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
