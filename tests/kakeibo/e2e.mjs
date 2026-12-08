// 画面の通し確認。使い方: node tests/kakeibo/e2e.mjs [スクリーンショットの保存先]
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shotDir = process.argv[2];
const PORT = 8765;
const BASE = `http://localhost:${PORT}/kakeibo/`;
const URL_TODAY = BASE + '?today=2026-12-07';
const KEY = 'kakeibo-data-v1';

const cats = [
  { id: 'food', name: '食品', taxRate: 8 },
  { id: 'daily', name: '生活雑貨', taxRate: 10 },
  { id: 'medical', name: '医療費', taxRate: 10 },
  { id: 'gas', name: 'ガソリン代', taxRate: 10 },
  { id: 'special', name: '特別費', taxRate: 10 },
];
const item = (name, categoryId, amount) => ({ name, categoryId, amount });
const seed = {
  version: 1,
  categories: cats,
  stores: [{ name: 'ハローズ', taxExclusive: false }, { name: 'レディ', taxExclusive: false }],
  receipts: [
    { id: 'r1', date: '2026-12-01', store: 'ハローズ', items: [item('卵', 'food', 213), item('肉', 'food', 500)] },
    { id: 'r2', date: '2026-12-02', store: 'レディ', items: [item('洗剤', 'daily', 2000)] },
    { id: 'r3', date: '2026-12-02', store: 'ハローズ', items: [item('魚', 'food', 300)] },
    { id: 'r4', date: '2026-12-05', store: 'ハローズ', items: [item('卵', 'food', 213)] },
  ],
};

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : ' — ' + detail}`);
};

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
const browser = await chromium.launch();

async function open(data, url = URL_TODAY) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: shotDir ? 2 : 1, hasTouch: true, isMobile: true, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  for (let i = 0; ; i++) {
    try { await page.goto(url); break; } catch (e) { if (i > 20) throw e; await new Promise((r) => setTimeout(r, 200)); }
  }
  if (data) {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(data)]);
    await page.reload();
  }
  await page.waitForSelector('#month-label');
  return { context, page, errors };
}
const text = (page, sel) => page.locator(sel).innerText();
const shot = async (page, name) => { if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); await page.screenshot({ path: path.join(shotDir, name + '.png') }); } };
const inView = (page, sel) => page.waitForFunction((s) => Math.abs(document.querySelector(s).getBoundingClientRect().left) < 2, sel, { timeout: 3000 }).then(() => true, () => false);
const goScreen = async (page, i, sel) => { await page.click(`#dots button[data-index="${i}"]`); return inView(page, sel); };

async function screens() {
  const { context, page, errors } = await open(seed);
  check('月ラベル', (await text(page, '#month-label')) === '2026年12月');
  check('月の合計', (await text(page, '#month-total')).includes('3,226円'), await text(page, '#month-total'));
  const d2 = await text(page, 'button.day[data-date="2026-12-02"]');
  check('複数店の日は件数と合計', d2.includes('2件') && d2.includes('2,300円'), d2);
  const d1 = await text(page, 'button.day[data-date="2026-12-01"]');
  check('1店の日は店名と金額', d1.includes('ハローズ') && d1.includes('713円'), d1);
  const stamps = await page.locator('.stamp').evaluateAll((els) => els.map((e) => e.closest('[data-date]').dataset.date));
  check('スタンプは 3・4・6日', JSON.stringify(stamps) === JSON.stringify(['2026-12-03', '2026-12-04', '2026-12-06']), JSON.stringify(stamps));
  check('日のマスは31個', (await page.locator('button.day').count()) === 31);
  const overflow = await page.locator('button.day').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
  check('カレンダーのマスから文字がはみ出さない', overflow === 0, String(overflow));
  const fits = await page.evaluate(() => { const c = document.querySelector('#screen-calendar'); return c.scrollHeight <= c.clientHeight + 1; });
  check('カレンダーは1画面に収まる', fits);
  check('最初はカレンダーが選ばれている', (await page.getAttribute('#dots button[data-index="0"]', 'aria-current')) === 'true');
  await shot(page, '1-calendar');

  check('日ごとの表へ移動', await goScreen(page, 1, '#screen-daily'));
  check('現在位置が2番目になる', (await page.getAttribute('#dots button[data-index="1"]', 'aria-current')) === 'true');
  check('日ごとの表は31行', (await page.locator('#screen-daily tbody tr').count()) === 31);
  const row2 = await text(page, '#screen-daily tbody tr:nth-child(2)');
  check('2日の行に分類ごとの金額', row2.includes('300') && row2.includes('2,000') && row2.includes('2,300'), row2);
  check('表の月計', (await text(page, '#screen-daily tfoot')).includes('3,226'));
  await shot(page, '2-daily');

  check('月の合計へ移動', await goScreen(page, 2, '#screen-summary'));
  const sum = await text(page, '#screen-summary');
  check('分類と品名ごとの合計', sum.includes('食品') && sum.includes('1,226円') && sum.includes('卵') && sum.includes('426円') && sum.includes('洗剤'), sum);
  await shot(page, '3-summary');

  check('お店ごとへ移動', await goScreen(page, 3, '#screen-stores'));
  const st = await text(page, '#screen-stores');
  check('お店の合計と回数', st.includes('ハローズ') && st.includes('1,226円') && st.includes('3回') && st.includes('レディ') && st.includes('1回'), st);
  await shot(page, '4-stores');

  check('買うペースへ移動', await goScreen(page, 4, '#screen-pace'));
  check('ペースは3回未満だと案内を出す', (await text(page, '#screen-pace')).includes('3回以上'));

  await page.click('#month-prev');
  check('前の月のラベル', (await text(page, '#month-label')) === '2026年11月');
  check('前の月の合計は0円', (await text(page, '#month-total')).includes('0円'));
  check('記録のない月の案内', (await text(page, '#screen-summary')).includes('まだ記録がありません') && (await text(page, '#screen-daily')).includes('まだ記録がありません') && (await text(page, '#screen-stores')).includes('まだ記録がありません'));
  check('記録より前の月にスタンプなし', (await page.locator('.stamp').count()) === 0);
  await page.click('#month-next');
  await page.click('#month-next');
  check('年をまたいで次の月へ', (await text(page, '#month-label')) === '2027年1月');
  check('横にはみ出さない', (await page.evaluate(() => document.documentElement.scrollWidth)) <= 393);
  check('エラーなし', errors.length === 0, errors.join(' | '));
  await context.close();
}

async function pace() {
  const data = structuredClone(seed);
  data.receipts.push({ id: 'r5', date: '2026-11-25', store: 'レディ', items: [item('卵', 'food', 200)] });
  const { context, page, errors } = await open(data);
  await goScreen(page, 4, '#screen-pace');
  const p = await text(page, '#screen-pace');
  check('ペースの表示', p.includes('卵') && p.includes('約5日ごと') && p.includes('12/5'), p);
  await shot(page, '5-pace');
  check('エラーなし（ペース）', errors.length === 0, errors.join(' | '));
  await context.close();
}

async function empty() {
  const { context, page, errors } = await open(null);
  check('初回起動でも表示される', (await text(page, '#month-label')) === '2026年12月');
  check('初回起動はスタンプなし', (await page.locator('.stamp').count()) === 0);
  check('初回起動は合計0円', (await text(page, '#month-total')).includes('0円'));
  check('エラーなし（初回）', errors.length === 0, errors.join(' | '));
  await context.close();
}

try {
  await screens();
  await pace();
  await empty();
} catch (e) {
  failed += 1;
  console.log('FAIL 例外: ' + (e.stack || e));
} finally {
  await browser.close();
  server.kill();
}
console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
