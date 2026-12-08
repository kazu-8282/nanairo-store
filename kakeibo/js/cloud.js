// 2台で共有するための保存先（Claude のページの中で開いたときに使う）。
// 保存の形: settings/main = { categories, stores }
//           months/YYYY-MM = { receipts: { [id]: { date, store, items, deleted } }, stamps: { [date]: 絵文字 | '' } }
// 月ごとに1つにまとめ、変わった所だけを書き足す。削除は deleted の印、スタンプの取り消しは '' で表す。
import { defaultData } from './store.js';

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.length > 0;
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ymOf = (date) => date.slice(0, 7);

// 変える前と後を比べて、書き込む内容だけを取り出す。
export function diffData(before, after) {
  const months = {};
  const month = (ym) => (months[ym] ??= {});
  const settingsOf = (d) => ({ categories: d.categories, stores: d.stores });
  const settings = same(settingsOf(before), settingsOf(after)) ? null : settingsOf(after);

  const old = new Map(before.receipts.map((r) => [r.id, r]));
  for (const r of after.receipts) {
    const prev = old.get(r.id);
    old.delete(r.id);
    if (prev && same(prev, r)) continue;
    (month(ymOf(r.date)).receipts ??= {})[r.id] = { date: r.date, store: r.store, items: r.items, deleted: false };
    if (prev && ymOf(prev.date) !== ymOf(r.date)) (month(ymOf(prev.date)).receipts ??= {})[r.id] = { deleted: true };
  }
  for (const r of old.values()) (month(ymOf(r.date)).receipts ??= {})[r.id] = { deleted: true };

  for (const [date, stamp] of Object.entries(after.stamps)) {
    if (before.stamps[date] !== stamp) (month(ymOf(date)).stamps ??= {})[date] = stamp;
  }
  for (const date of Object.keys(before.stamps)) {
    if (!(date in after.stamps)) (month(ymOf(date)).stamps ??= {})[date] = '';
  }
  return { settings, months };
}

// 保存されている内容から、画面で使うデータを組み立てる。共有データは信用せず、形の合うものだけ使う。
export function dataFromDocs(settings, months) {
  const data = defaultData();
  if (isObj(settings)) {
    if (Array.isArray(settings.categories)) {
      const seen = new Set();
      const cats = settings.categories.filter((c) => isObj(c) && isText(c.id) && isText(c.name) && Number.isFinite(c.taxRate) && c.taxRate >= 0 && !seen.has(c.id) && seen.add(c.id))
        .map((c) => ({ id: c.id, name: c.name, taxRate: c.taxRate }));
      if (cats.length > 0) data.categories = cats;
    }
    if (Array.isArray(settings.stores)) {
      data.stores = settings.stores.filter((s) => isObj(s) && isText(s.name)).map((s) => ({ name: s.name, taxExclusive: s.taxExclusive === true }));
    }
  }
  for (const [ym, body] of Object.entries(months ?? {})) {
    if (!/^\d{4}-\d{2}$/.test(ym) || !isObj(body)) continue;
    for (const [id, r] of Object.entries(isObj(body.receipts) ? body.receipts : {})) {
      if (!isObj(r) || r.deleted === true || !isDate(r.date) || !isText(r.store) || !Array.isArray(r.items)) continue;
      const items = r.items
        .filter((it) => isObj(it) && typeof it.name === 'string' && isText(it.categoryId) && Number.isSafeInteger(it.amount) && it.amount > 0)
        .map((it) => ({ name: it.name, categoryId: it.categoryId, amount: it.amount }));
      if (items.length > 0) data.receipts.push({ id, date: r.date, store: r.store, items });
    }
    for (const [date, stamp] of Object.entries(isObj(body.stamps) ? body.stamps : {})) {
      if (isDate(date) && isText(stamp) && stamp.length <= 16) data.stamps[date] = stamp;
    }
  }
  data.receipts.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  return data;
}

// db: Claude のページが用意する保存先。onData: 内容が届くたびに呼ぶ。
// onStatus({ ready, error }): ready = 最新の内容を確認できて、書き込んでよい状態。
export function createCloudBackend(db, { onData, onStatus }) {
  let settings = null;
  let months = {};
  const got = { settings: false, months: false };
  const confirmed = { settings: false, months: false };
  const known = new Set(); // すでに保存先にある月
  let failed = false;

  const emit = () => {
    if (got.settings && got.months) onData(dataFromDocs(settings, months));
    if (!failed) onStatus({ ready: confirmed.settings && confirmed.months, error: false });
  };
  const onError = () => {
    failed = true;
    onStatus({ ready: false, error: true });
  };

  db.doc('settings/main').onSnapshot((snap) => {
    settings = snap.exists ? snap.data() : null;
    got.settings = true;
    if (!snap.metadata?.fromCache) confirmed.settings = true;
    emit();
  }, onError);

  db.collection('months').onSnapshot((snap) => {
    months = {};
    for (const doc of snap.docs) {
      months[doc.id] = doc.data();
      known.add(doc.id);
    }
    got.months = true;
    if (!snap.metadata?.fromCache) confirmed.months = true;
    emit();
  }, onError);

  return {
    // 変える前と後の差だけを書き込む。失敗したら例外を投げる。
    async persist(before, after) {
      const diff = diffData(before, after);
      // 月をまたぐ移動では、新しい月への書き込みを先にして、途中で失敗しても記録が消えないようにする
      const order = Object.keys(diff.months).sort((a, b) => {
        const adds = (ym) => Object.values(diff.months[ym].receipts ?? {}).some((r) => !r.deleted);
        return Number(adds(b)) - Number(adds(a));
      });
      for (const ym of order) {
        const ref = db.collection('months').doc(ym);
        const patch = diff.months[ym];
        if (known.has(ym)) await ref.update(patch);
        else {
          await ref.set({ receipts: patch.receipts ?? {}, stamps: patch.stamps ?? {} });
          known.add(ym);
        }
      }
      if (diff.settings) await db.doc('settings/main').set(diff.settings);
    },
  };
}
