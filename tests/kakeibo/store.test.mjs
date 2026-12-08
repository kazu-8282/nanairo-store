import test from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, defaultData, load, loadResult, save, validateBackup, exportText, newId } from '../../kakeibo/js/store.js';

const fakeStorage = (initial = {}) => {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

const sample = () => ({
  ...defaultData(),
  receipts: [{ id: 'r1', date: '2026-12-07', store: 'ハローズ', items: [{ name: '卵', categoryId: 'food', amount: 213 }] }],
});
const broken = (change) => {
  const d = sample();
  change(d);
  return JSON.stringify(d);
};

test('初期データは分類5つ・お店2つ', () => {
  const d = defaultData();
  assert.equal(d.version, 1);
  assert.deepEqual(d.categories, [
    { id: 'food', name: '食品', taxRate: 8 },
    { id: 'daily', name: '生活雑貨', taxRate: 10 },
    { id: 'medical', name: '医療費', taxRate: 10 },
    { id: 'gas', name: 'ガソリン代', taxRate: 10 },
    { id: 'special', name: '特別費', taxRate: 10 },
  ]);
  assert.deepEqual(d.stores, [{ name: 'ハローズ', taxExclusive: false }, { name: 'レディ', taxExclusive: false }]);
  assert.deepEqual(d.receipts, []);
});

test('load は空のストレージで初期データを返す', () => {
  assert.deepEqual(load(fakeStorage()), defaultData());
});

test('load は壊れた保存内容でも初期データを返す', () => {
  assert.deepEqual(load(fakeStorage({ [STORAGE_KEY]: '{こわれた' })), defaultData());
  assert.deepEqual(load(fakeStorage({ [STORAGE_KEY]: '{"version":1}' })), defaultData());
});

test('save したものを load で読める', () => {
  const s = fakeStorage();
  save(sample(), s);
  assert.equal(STORAGE_KEY, 'kakeibo-data-v1');
  assert.deepEqual(load(s), sample());
});

test('validateBackup は書き出したデータを受け入れる', () => {
  const res = validateBackup(exportText(sample()));
  assert.equal(res.ok, true);
  assert.deepEqual(res.data, sample());
});

test('validateBackup は JSON でないもの・形の違うものを断る', () => {
  for (const text of ['abc', '{}', '[]', 'null', '{"version":2,"categories":[],"stores":[],"receipts":[]}']) {
    const res = validateBackup(text);
    assert.equal(res.ok, false, text);
    assert.equal(typeof res.error, 'string');
  }
});

test('validateBackup は金額・分類・日付がおかしいレシートを断る', () => {
  const cases = [
    (d) => { d.receipts[0].items[0].amount = -1; },
    (d) => { d.receipts[0].items[0].amount = '100'; },
    (d) => { d.receipts[0].items[0].amount = 1.5; },
    (d) => { d.receipts[0].items[0].categoryId = 'nazo'; },
    (d) => { d.receipts[0].date = '2026/12/07'; },
    (d) => { d.receipts[0].store = ''; },
    (d) => { delete d.receipts[0].items; },
    (d) => { d.receipts[0].items[0].name = 5; },
    (d) => { d.categories[0].taxRate = 'x'; },
    (d) => { d.stores[0] = 'ハローズ'; },
  ];
  cases.forEach((change, i) => assert.equal(validateBackup(broken(change)).ok, false, 'case ' + i));
});

test('newId は接頭辞つきで毎回ちがう', () => {
  const a = newId('r');
  assert.ok(a.startsWith('r'));
  assert.notEqual(a, newId('r'));
});

test('loadResult は読めない保存内容を別の場所に退避して知らせる', () => {
  const s = fakeStorage({ [STORAGE_KEY]: '{こわれた' });
  const res = loadResult(s);
  assert.deepEqual(res.data, defaultData());
  assert.equal(res.problem, 'broken');
  assert.equal(s.getItem(STORAGE_KEY + '-broken'), '{こわれた');
});

test('loadResult は正常なら problem なし', () => {
  assert.equal(loadResult(fakeStorage()).problem, null);
});

test('loadResult は保存領域が使えなくても落ちない', () => {
  const res = loadResult({ getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
  assert.deepEqual(res.data, defaultData());
  assert.equal(res.problem, 'unavailable');
});

test('validateBackup は分類が空・重複のデータを断る', () => {
  assert.equal(validateBackup(broken((d) => { d.categories = []; d.receipts = []; })).ok, false);
  assert.equal(validateBackup(broken((d) => { d.categories.push({ id: 'food', name: 'x', taxRate: 8 }); })).ok, false);
});

test('初期データのスタンプは空', () => {
  assert.deepEqual(defaultData().stamps, {});
});

test('スタンプのない古いデータは、空のスタンプを足して読み込む', () => {
  const old = sample();
  delete old.stamps;
  const res = validateBackup(JSON.stringify(old));
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.stamps, {});
  assert.deepEqual(loadResult(fakeStorage({ [STORAGE_KEY]: JSON.stringify(old) })).data.stamps, {});
});

test('スタンプつきのデータを保存して読める', () => {
  const d = { ...sample(), stamps: { '2026-12-03': '🐰' } };
  assert.deepEqual(validateBackup(exportText(d)).data.stamps, { '2026-12-03': '🐰' });
});

test('validateBackup はおかしなスタンプを断る', () => {
  assert.equal(validateBackup(broken((d) => { d.stamps = { '12/3': '🐰' }; })).ok, false);
  assert.equal(validateBackup(broken((d) => { d.stamps = { '2026-12-03': 5 }; })).ok, false);
  assert.equal(validateBackup(broken((d) => { d.stamps = { '2026-12-03': 'x'.repeat(20) }; })).ok, false);
  assert.equal(validateBackup(broken((d) => { d.stamps = ['🐰']; })).ok, false);
});
