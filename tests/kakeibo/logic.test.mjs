import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAmount, addTax, receiptTotal, dayTotals, dailyTable, monthSummary,
  storeSummary, paceList, noMoneyDays, stampFor, suggestItems,
} from '../../kakeibo/js/logic.js';

const cats = [
  { id: 'food', name: '食品', taxRate: 8 },
  { id: 'daily', name: '生活雑貨', taxRate: 10 },
  { id: 'medical', name: '医療費', taxRate: 10 },
];
let n = 0;
const r = (date, store, items) => ({
  id: 'r' + (++n), date, store,
  items: items.map(([name, categoryId, amount]) => ({ name, categoryId, amount })),
});

const dec = [
  r('2026-12-01', 'ハローズ', [['卵', 'food', 120]]),
  r('2026-12-02', 'レディ', [['洗剤', 'daily', 2000]]),
  r('2026-12-02', 'ハローズ', [['魚', 'food', 300]]),
];

test('parseAmount は全角数字・カンマ・円を数値にする', () => {
  assert.equal(parseAmount('１，２００円'), 1200);
  assert.equal(parseAmount(' 1,200 '), 1200);
  assert.equal(parseAmount('198'), 198);
});

test('parseAmount は空・0・文字を null にする', () => {
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('0'), null);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount('-5'), null);
  assert.equal(parseAmount('1.5'), null);
});

test('addTax は税を足して端数を切り捨てる', () => {
  assert.equal(addTax(198, 8), 213);
  assert.equal(addTax(100, 10), 110);
});

test('receiptTotal は品物の合計', () => {
  assert.equal(receiptTotal(r('2026-12-01', 'A', [['a', 'food', 100], ['b', 'daily', 50]])), 150);
});

test('dayTotals は同じ日の複数のお店をまとめる', () => {
  const t = dayTotals(dec, '2026-12');
  assert.deepEqual(t['2026-12-02'], { total: 2300, stores: ['レディ', 'ハローズ'] });
  assert.deepEqual(t['2026-12-01'], { total: 120, stores: ['ハローズ'] });
  assert.equal(t['2026-12-03'], undefined);
});

test('dayTotals は同じお店を重複させず、他の月を含めない', () => {
  const rs = [...dec, r('2026-12-02', 'レディ', [['x', 'daily', 1]]), r('2026-11-30', 'レディ', [['x', 'daily', 9]])];
  const t = dayTotals(rs, '2026-12');
  assert.deepEqual(t['2026-12-02'].stores, ['レディ', 'ハローズ']);
  assert.equal(t['2026-11-30'], undefined);
});

test('dailyTable は月の全日の行と分類ごとの合計を返す', () => {
  const t = dailyTable(dec, '2026-12', cats);
  assert.equal(t.rows.length, 31);
  assert.equal(t.rows[0].date, '2026-12-01');
  assert.deepEqual(t.rows[1].cells, { food: 300, daily: 2000, medical: 0 });
  assert.equal(t.rows[1].total, 2300);
  assert.deepEqual(t.totals, { food: 420, daily: 2000, medical: 0 });
  assert.equal(t.grand, 2420);
  assert.equal(dailyTable([], '2026-02', cats).rows.length, 28);
});

test('monthSummary は分類と品名ごとに多い順でまとめる', () => {
  const rs = [
    r('2026-12-01', 'A', [['肉', 'food', 500], ['魚', 'food', 400]]),
    r('2026-12-03', 'A', [['肉', 'food', 300], ['', 'daily', 5000]]),
    r('2026-11-03', 'A', [['肉', 'food', 999]]),
  ];
  assert.deepEqual(monthSummary(rs, '2026-12', cats), [
    { categoryId: 'daily', name: '生活雑貨', total: 5000, items: [{ name: 'まとめ', total: 5000 }] },
    { categoryId: 'food', name: '食品', total: 1200, items: [{ name: '肉', total: 800 }, { name: '魚', total: 400 }] },
  ]);
});

test('storeSummary はお店ごとの合計と件数を多い順で返す', () => {
  assert.deepEqual(storeSummary(dec, '2026-12'), [
    { store: 'レディ', total: 2000, visits: 1 },
    { store: 'ハローズ', total: 420, visits: 2 },
  ]);
});

test('paceList は3日以上買った品名の平均間隔を返す', () => {
  const rs = [
    r('2026-12-01', 'A', [['卵', 'food', 200], ['卵', 'food', 200]]),
    r('2026-12-07', 'A', [['卵', 'food', 200], ['肉', 'food', 1]]),
    r('2026-12-13', 'B', [['卵', 'food', 200], ['肉', 'food', 1], ['', 'food', 1]]),
    r('2026-12-01', 'B', [['', 'food', 1]]),
    r('2026-12-07', 'B', [['', 'food', 1]]),
  ];
  assert.deepEqual(paceList(rs), [{ name: '卵', intervalDays: 6, lastDate: '2026-12-13', count: 3 }]);
});

test('paceList は同じ日の重複を1回と数える', () => {
  const rs = [
    r('2026-12-01', 'A', [['卵', 'food', 1]]),
    r('2026-12-01', 'B', [['卵', 'food', 1]]),
    r('2026-12-07', 'A', [['卵', 'food', 1]]),
  ];
  assert.deepEqual(paceList(rs), []);
});

test('paceList は月をまたいでも日数を正しく数え、前回が新しい順に並べる', () => {
  const rs = [
    r('2026-11-25', 'A', [['米', 'food', 1], ['卵', 'food', 1]]),
    r('2026-12-05', 'A', [['米', 'food', 1], ['卵', 'food', 1]]),
    r('2026-12-15', 'A', [['米', 'food', 1]]),
    r('2026-12-06', 'A', [['卵', 'food', 1]]),
  ];
  assert.deepEqual(paceList(rs), [
    { name: '米', intervalDays: 10, lastDate: '2026-12-15', count: 3 },
    { name: '卵', intervalDays: 6, lastDate: '2026-12-06', count: 3 },
  ]);
});

test('noMoneyDays は最初の記録日から昨日までの支出ゼロの日', () => {
  const rs = [r('2026-12-03', 'A', [['a', 'food', 1]]), r('2026-12-05', 'A', [['a', 'food', 1]])];
  assert.deepEqual(noMoneyDays(rs, '2026-12', '2026-12-07'), ['2026-12-04', '2026-12-06']);
});

test('noMoneyDays は記録がない場合や最初の記録より前の月では空', () => {
  const rs = [r('2026-12-03', 'A', [['a', 'food', 1]])];
  assert.deepEqual(noMoneyDays([], '2026-12', '2026-12-07'), []);
  assert.deepEqual(noMoneyDays(rs, '2026-11', '2026-12-07'), []);
  assert.deepEqual(noMoneyDays(rs, '2027-01', '2026-12-07'), []);
});

test('noMoneyDays は前の月から続く場合、月の1日から数える', () => {
  const rs = [r('2026-11-28', 'A', [['a', 'food', 1]])];
  assert.deepEqual(noMoneyDays(rs, '2026-12', '2026-12-03'), ['2026-12-01', '2026-12-02']);
});

test('stampFor は日付ごとに決まった絵文字を返す', () => {
  const set = ['🐰', '🌸', '⭐', '🐱', '🍀', '🎀'];
  assert.equal(stampFor('2026-12-06'), set[0]);
  assert.equal(stampFor('2026-12-07'), set[1]);
  assert.equal(stampFor('2026-12-07'), stampFor('2026-11-07'));
});

test('suggestItems は最近使った順に、最新の分類つきで返す', () => {
  const rs = [
    r('2026-12-01', 'A', [['卵', 'daily', 1], ['たまねぎ', 'food', 1]]),
    r('2026-12-05', 'A', [['卵', 'food', 1], ['', 'food', 1]]),
    r('2026-12-03', 'A', [['肉', 'food', 1]]),
  ];
  assert.deepEqual(suggestItems(rs, ''), [
    { name: '卵', categoryId: 'food' },
    { name: '肉', categoryId: 'food' },
    { name: 'たまねぎ', categoryId: 'food' },
  ]);
  assert.deepEqual(suggestItems(rs, 'たま'), [{ name: 'たまねぎ', categoryId: 'food' }]);
});

test('suggestItems は最大8件', () => {
  const rs = [r('2026-12-01', 'A', Array.from({ length: 12 }, (_, i) => ['品' + i, 'food', 1]))];
  assert.equal(suggestItems(rs, '').length, 8);
});

test('空のデータでも落ちない', () => {
  assert.deepEqual(dayTotals([], '2026-12'), {});
  assert.equal(dailyTable([], '2026-12', cats).grand, 0);
  assert.deepEqual(monthSummary([], '2026-12', cats), []);
  assert.deepEqual(storeSummary([], '2026-12'), []);
  assert.deepEqual(paceList([]), []);
  assert.deepEqual(suggestItems([], ''), []);
});
