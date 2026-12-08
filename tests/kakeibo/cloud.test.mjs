import test from 'node:test';
import assert from 'node:assert/strict';
import { diffData, dataFromDocs } from '../../kakeibo/js/cloud.js';
import { defaultData } from '../../kakeibo/js/store.js';
import { scanPrompt, receiptFromScan } from '../../kakeibo/js/logic.js';

const rc = (id, date, store, amount = 100) => ({ id, date, store, items: [{ name: '卵', categoryId: 'food', amount }] });
const base = () => ({ ...defaultData(), receipts: [rc('r1', '2026-12-01', 'ハローズ')], stamps: { '2026-12-03': '🐰' } });
const body = (r) => ({ date: r.date, store: r.store, items: r.items, deleted: false });

test('diffData は変化がなければ何も書かない', () => {
  assert.deepEqual(diffData(base(), base()), { settings: null, months: {} });
});

test('diffData は追加したレシートをその月に書く', () => {
  const after = base();
  after.receipts.push(rc('r2', '2026-11-20', 'レディ'));
  assert.deepEqual(diffData(base(), after), { settings: null, months: { '2026-11': { receipts: { r2: body(after.receipts[1]) } } } });
});

test('diffData は同じ月の編集を上書きとして書く', () => {
  const after = base();
  after.receipts[0].items[0].amount = 999;
  assert.deepEqual(diffData(base(), after).months, { '2026-12': { receipts: { r1: body(after.receipts[0]) } } });
});

test('diffData は別の月への移動を、新しい月に書き＋元の月から消す', () => {
  const after = base();
  after.receipts[0].date = '2027-01-05';
  assert.deepEqual(diffData(base(), after).months, {
    '2027-01': { receipts: { r1: body(after.receipts[0]) } },
    '2026-12': { receipts: { r1: { deleted: true } } },
  });
});

test('diffData は削除を deleted の印で書く', () => {
  const after = base();
  after.receipts = [];
  assert.deepEqual(diffData(base(), after).months, { '2026-12': { receipts: { r1: { deleted: true } } } });
});

test('diffData はスタンプの追加・変更・取り消しを書く', () => {
  const after = base();
  after.stamps = { '2026-12-04': '⭐' };
  assert.deepEqual(diffData(base(), after).months, { '2026-12': { stamps: { '2026-12-04': '⭐', '2026-12-03': '' } } });
});

test('diffData は分類やお店の変更を settings として書く', () => {
  const after = base();
  after.stores.push({ name: 'コスモス', taxExclusive: true });
  const d = diffData(base(), after);
  assert.deepEqual(d.settings, { categories: after.categories, stores: after.stores });
  assert.deepEqual(d.months, {});
});

test('dataFromDocs は月ごとの保存内容から全体を組み立てる', () => {
  const data = dataFromDocs(null, {
    '2026-12': { receipts: { r1: body(rc('r1', '2026-12-01', 'ハローズ')), r9: { date: '2026-12-02', store: 'x', items: [], deleted: true } }, stamps: { '2026-12-03': '🐰', '2026-12-04': '' } },
    '2026-11': { receipts: { r2: body(rc('r2', '2026-11-20', 'レディ')) } },
  });
  assert.deepEqual(data.categories, defaultData().categories);
  assert.deepEqual(data.stores, defaultData().stores);
  assert.deepEqual(data.receipts, [rc('r2', '2026-11-20', 'レディ'), rc('r1', '2026-12-01', 'ハローズ')]);
  assert.deepEqual(data.stamps, { '2026-12-03': '🐰' });
});

test('dataFromDocs は保存された分類とお店を使う', () => {
  const settings = { categories: [{ id: 'food', name: 'たべもの', taxRate: 8 }], stores: [{ name: 'コスモス', taxExclusive: true }] };
  const data = dataFromDocs(settings, {});
  assert.deepEqual(data.categories, settings.categories);
  assert.deepEqual(data.stores, settings.stores);
  assert.deepEqual(data.receipts, []);
});

test('dataFromDocs はおかしな保存内容を捨てても落ちない', () => {
  const data = dataFromDocs({ categories: 'x', stores: [5, { name: '', taxExclusive: false }] }, {
    'bad-month': { receipts: { r0: body(rc('r0', '2026-12-01', 'A')) } },
    '2026-12': {
      receipts: {
        a: 5,
        b: { date: '2026/12/01', store: 'A', items: [{ name: 'x', categoryId: 'food', amount: 1 }] },
        c: { date: '2026-12-01', store: 'A', items: [{ name: 'x', categoryId: 'food', amount: -1 }, { name: 5, categoryId: 'food', amount: 1 }] },
        d: { date: '2026-12-05', store: 'A', items: [{ name: 'ok', categoryId: 'food', amount: 10 }, { name: 'ng', categoryId: 'food', amount: '10' }] },
      },
      stamps: { '2026-12-03': 5, 'x': '🐰', '2026-12-06': 'x'.repeat(30) },
    },
    '2026-10': 'こわれた',
  });
  assert.deepEqual(data.categories, defaultData().categories);
  assert.deepEqual(data.stores, []);
  assert.deepEqual(data.receipts, [{ id: 'd', date: '2026-12-05', store: 'A', items: [{ name: 'ok', categoryId: 'food', amount: 10 }] }]);
  assert.deepEqual(data.stamps, {});
});

test('組み立てたデータを書き戻しても差分が出ない', () => {
  const months = { '2026-12': { receipts: { r1: body(rc('r1', '2026-12-01', 'ハローズ')) }, stamps: { '2026-12-03': '🐰' } } };
  const data = dataFromDocs(null, months);
  assert.deepEqual(diffData(data, structuredClone(data)), { settings: null, months: {} });
});

// ---- レシート写真の読み取り ----
const cats = defaultData().categories;

test('scanPrompt は分類・お店・よく買う品名・今日の日付を伝える', () => {
  const p = scanPrompt(cats, ['ハローズ', 'レディ'], ['卵', '肉'], '2026-12-07');
  for (const word of ['食品', '特別費', 'ハローズ', 'レディ', '卵', '2026-12-07', 'JSON', 'pricesIncludeTax']) assert.ok(p.includes(word), word);
});

test('receiptFromScan は読み取り結果を入力用の形に直す', () => {
  const res = receiptFromScan({
    store: 'ハローズ', date: '2026-12-05', pricesIncludeTax: false, total: 430,
    items: [{ name: '卵', category: '食品', price: 198 }, { name: '洗剤', category: '生活雑貨', price: '200' }],
  }, cats, '2026-12-07');
  assert.deepEqual(res, {
    date: '2026-12-05', store: 'ハローズ', taxExclusive: true, total: 430,
    items: [{ name: '卵', categoryId: 'food', amount: 198 }, { name: '洗剤', categoryId: 'daily', amount: 200 }],
  });
});

test('receiptFromScan は欠けた・おかしな値を安全な値に置きかえる', () => {
  const res = receiptFromScan({
    store: 5, date: '12/5', pricesIncludeTax: 'yes', total: 'abc',
    items: [{ name: 'あ'.repeat(40), category: 'なぞ', price: 100.4 }, { name: 'x', price: -5 }, { name: 'y', price: 'abc' }, 'ゴミ', { price: 50 }],
  }, cats, '2026-12-07');
  assert.equal(res.date, '2026-12-07');
  assert.equal(res.store, '');
  assert.equal(res.taxExclusive, false);
  assert.equal(res.total, null);
  assert.deepEqual(res.items, [{ name: 'あ'.repeat(20), categoryId: 'food', amount: 100 }, { name: '', categoryId: 'food', amount: 50 }]);
});

test('receiptFromScan は品物が読めなければ null', () => {
  assert.equal(receiptFromScan({ store: 'A', items: [] }, cats, '2026-12-07'), null);
  assert.equal(receiptFromScan('こんにちは', cats, '2026-12-07'), null);
  assert.equal(receiptFromScan(null, cats, '2026-12-07'), null);
  assert.equal(receiptFromScan({ items: 'x' }, cats, '2026-12-07'), null);
});

test('receiptFromScan は品物を60件までにする', () => {
  const items = Array.from({ length: 80 }, (_, i) => ({ name: 'p' + i, category: '食品', price: 10 }));
  assert.equal(receiptFromScan({ items }, cats, '2026-12-07').items.length, 60);
});
