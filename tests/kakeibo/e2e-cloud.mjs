// 共有モード（Claude のページの中）の通し確認。window.claude はテスト用のまねを使う。
// 使い方: node tests/kakeibo/e2e-cloud.mjs [スクリーンショットの保存先]
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const shotDir = process.argv[2];
const PORT = 8766;
const URL_TODAY = `http://localhost:${PORT}/kakeibo/?today=2026-12-07`;
const fake = fs.readFileSync(path.join(here, 'fake-claude.js'), 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const item = (name, categoryId, amount) => ({ name, categoryId, amount });
const rec = (date, store, items) => ({ date, store, items, deleted: false });
const seedDocs = {
  'months/2026-12': {
    receipts: {
      r1: rec('2026-12-01', 'ハローズ', [item('卵', 'food', 213), item('肉', 'food', 500)]),
      r2: rec('2026-12-02', 'レディ', [item('洗剤', 'daily', 2000)]),
      r3: rec('2026-12-02', 'ハローズ', [item('魚', 'food', 300)]),
      r4: rec('2026-12-05', 'ハローズ', [item('卵', 'food', 213)]),
    },
    stamps: {},
  },
};
const scanJson = {
  store: 'ハローズ', date: '2026-12-05', pricesIncludeTax: false, total: 430,
  items: [{ name: '卵', category: '食品', price: 198 }, { name: '洗剤', category: '生活雑貨', price: 200 }],
};

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === '' ? '' : ' — ' + detail}`);
};

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
const browser = await chromium.launch();

async function open(docs, cfg = {}) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: shotDir ? 2 : 1, hasTouch: true, isMobile: true });
  await context.addInitScript(fake);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  for (let i = 0; ; i++) {
    try { await page.goto(URL_TODAY); break; } catch (e) { if (i > 20) throw e; await new Promise((r) => setTimeout(r, 200)); }
  }
  await page.evaluate(([d, c]) => { localStorage.setItem('fake-claude-db', d); localStorage.setItem('fake-claude-cfg', c); }, [JSON.stringify(docs ?? {}), JSON.stringify(cfg)]);
  await page.reload();
  await page.waitForSelector('#month-label');
  return { context, page, errors };
}
const text = (page, sel) => page.locator(sel).innerText();
const shot = async (page, name) => { if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); await page.screenshot({ path: path.join(shotDir, name + '.png') }); } };
const docs = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('fake-claude-db')));
const total = (page, want) => page.waitForFunction((w) => document.querySelector('#month-total').textContent.includes(w), want, { timeout: 5000 }).then(() => true, () => false);
const openForm = async (page) => { await page.click('#add-receipt'); await page.waitForSelector('#receipt-form[open]'); };
const formOpen = (page) => page.locator('#receipt-form[open]').count().then((n) => n === 1);
const closed = (page) => page.waitForSelector('#receipt-form[open]', { state: 'detached', timeout: 5000 }).then(() => true, () => false);

async function sharing() {
  const { context, page, errors } = await open(seedDocs);
  check('共有の記録が表示される', await total(page, '3,226円'), await text(page, '#month-total'));
  check('準備ができたら入力できる', await page.locator('#add-receipt').isVisible());
  check('お知らせは消える', !(await page.isVisible('#notice')));
  check('スマホの中には保存しない', (await page.evaluate(() => localStorage.getItem('kakeibo-data-v1'))) === null);

  await openForm(page);
  await page.fill('.rf-row .rf-name', 'パン');
  await page.fill('.rf-row .rf-amount', '500');
  await page.click('#rf-save');
  check('保存すると閉じる', await closed(page));
  check('保存した分が合計に入る', await total(page, '3,726円'));
  let d = await docs(page);
  const added = Object.entries(d['months/2026-12'].receipts).find(([, r]) => r.items?.[0]?.name === 'パン');
  check('共有の保存先に書かれる', Boolean(added) && added[1].date === '2026-12-07' && added[1].deleted === false && added[1].items[0].amount === 500, JSON.stringify(added));
  check('ほかのレシートはそのまま', d['months/2026-12'].receipts.r1.items.length === 2);
  check('変えていない設定は書かない', !('settings/main' in d));

  await page.reload();
  await page.waitForSelector('#month-label');
  check('開き直しても残る', await total(page, '3,726円'));

  // スタンプ
  await page.click('button.day[data-date="2026-12-03"]');
  await page.waitForSelector('#day-menu[open]');
  const st = await text(page, '.stamp-choice >> nth=0');
  await page.click('.stamp-choice >> nth=0');
  await page.waitForSelector('button.day[data-date="2026-12-03"] .stamp');
  check('スタンプが共有の保存先に書かれる', (await docs(page))['months/2026-12'].stamps['2026-12-03'] === st);
  await page.click('button.day[data-date="2026-12-03"]');
  await page.click('#dm-clear');
  await page.waitForSelector('button.day[data-date="2026-12-03"] .stamp', { state: 'detached' });
  check('スタンプの取り消しも書かれる', (await docs(page))['months/2026-12'].stamps['2026-12-03'] === '');

  // 別の月へ移動
  await page.click('button.day[data-date="2026-12-07"]');
  await page.click('#receipt-list .edit-receipt');
  await page.waitForSelector('#receipt-form[open]');
  await page.fill('#rf-date', '2026-11-20');
  await page.click('#rf-save');
  check('別の月へ動かすと今月から減る', (await closed(page)) && (await total(page, '3,226円')));
  d = await docs(page);
  check('新しい月に書かれ、元の月では消した印になる', d['months/2026-11']?.receipts[added[0]]?.date === '2026-11-20' && d['months/2026-12'].receipts[added[0]].deleted === true, JSON.stringify(d['months/2026-11']));
  await page.click('#month-prev');
  check('動かした先の月に出る', await total(page, '500円'));

  // 削除
  await page.click('button.day[data-date="2026-11-20"]');
  await page.click('#receipt-list .edit-receipt');
  await page.waitForSelector('#receipt-form[open]');
  await page.click('#rf-delete');
  await page.click('#rf-delete');
  check('削除できる', (await closed(page)) && (await total(page, '0円')));
  check('削除は消した印で書かれる', (await docs(page))['months/2026-11'].receipts[added[0]].deleted === true);
  await page.click('#month-next');

  // 書き込みの失敗
  await page.evaluate(() => localStorage.setItem('fake-claude-fail', '1'));
  await openForm(page);
  await page.fill('.rf-row .rf-amount', '700');
  await page.click('#rf-save');
  await page.waitForFunction(() => document.querySelector('#rf-msg').textContent !== '');
  check('保存に失敗したら閉じずに知らせる', (await formOpen(page)) && (await text(page, '#rf-msg')).includes('保存できませんでした'));
  await page.click('#rf-cancel');
  check('失敗した分は表示しない', await total(page, '3,226円'), await text(page, '#month-total'));
  await page.evaluate(() => localStorage.removeItem('fake-claude-fail'));

  // 設定
  await page.click('#open-settings');
  await page.waitForSelector('#settings[open]');
  check('共有モードではバックアップを出さない', !(await page.isVisible('#backup-export')) && !(await page.isVisible('.file-btn')));
  await page.click('#cat-add');
  await page.waitForFunction(() => document.querySelectorAll('.cat-row').length === 6);
  d = await docs(page);
  check('分類の追加が共有の保存先に書かれる', d['settings/main']?.categories.length === 6 && d['settings/main'].stores.length === 2);
  await page.click('#st-close');
  check('エラーなし（共有）', errors.length === 0, errors.join(' | '));
  await context.close();
}

async function scanning() {
  const { context, page, errors } = await open(seedDocs, { sampleJson: scanJson });
  await total(page, '3,226円');
  await openForm(page);
  await page.waitForSelector('#rf-scan:not([hidden])');
  await shot(page, 'c1-form');
  await page.setInputFiles('#rf-scan-file', { name: 'receipt.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(() => document.querySelectorAll('.rf-row').length === 2, null, { timeout: 5000 }).catch(() => {});
  const calls = await page.evaluate(() => window.__sampleCalls);
  check('写真を1枚つけて読み取りを頼む', calls.length === 1 && calls[0].images === 1 && calls[0].input.includes('食品') && calls[0].input.includes('ハローズ'), JSON.stringify(calls).slice(0, 200));
  check('読み取った日付とお店が入る', (await page.inputValue('#rf-date')) === '2026-12-05' && (await page.inputValue('#rf-store')) === 'ハローズ');
  check('税抜のレシートは税抜で入力になる', await page.isChecked('#rf-tax-exclusive'));
  const rows = await page.locator('.rf-row').evaluateAll((els) => els.map((e) => [e.querySelector('.rf-name').value, e.querySelector('.rf-category').value, e.querySelector('.rf-amount').value].join('/')));
  check('読み取った品物が行に入る', JSON.stringify(rows) === JSON.stringify(['卵/food/198', '洗剤/daily/200']), JSON.stringify(rows));
  check('合計は税込で出る', (await text(page, '#rf-total')).includes('433円'));
  check('レシートの合計との差を知らせる', (await text(page, '#rf-check')).includes('430円') && (await text(page, '#rf-check')).includes('3円'), await text(page, '#rf-check'));
  check('読み取っただけでは保存しない', (await formOpen(page)) && (await text(page, '#month-total')).includes('3,226円'));
  await shot(page, 'c2-scanned');
  await page.click('#rf-save');
  check('確かめて保存すると記録される', (await closed(page)) && (await total(page, '3,659円')), await text(page, '#month-total'));

  // 編集では読み取りボタンを出さない
  await page.click('button.day[data-date="2026-12-01"]');
  await page.click('#receipt-list .edit-receipt');
  await page.waitForSelector('#receipt-form[open]');
  check('編集では読み取りを出さない', !(await page.isVisible('#rf-scan')));
  await page.click('#rf-cancel');
  check('エラーなし（読み取り）', errors.length === 0, errors.join(' | '));
  await context.close();

  // 新しいお店のレシート
  let s = await open(seedDocs, { sampleJson: { ...scanJson, store: 'コスモス', pricesIncludeTax: true, total: 398 } });
  await total(s.page, '3,226円');
  await openForm(s.page);
  await s.page.setInputFiles('#rf-scan-file', { name: 'r.png', mimeType: 'image/png', buffer: PNG });
  await s.page.waitForFunction(() => document.querySelectorAll('.rf-row').length === 2, null, { timeout: 5000 }).catch(() => {});
  check('知らないお店は新しいお店として入る', (await s.page.inputValue('#rf-store')) === '__new__' && (await s.page.inputValue('#rf-new-store')) === 'コスモス');
  check('税込のレシートは税抜オフ', !(await s.page.isChecked('#rf-tax-exclusive')));
  check('合計が合えばそう伝える', (await text(s.page, '#rf-check')).includes('同じ'), await text(s.page, '#rf-check'));
  await s.context.close();

  // 読み取れなかったとき
  s = await open(seedDocs, { sampleJson: { items: [] } });
  await total(s.page, '3,226円');
  await openForm(s.page);
  await s.page.setInputFiles('#rf-scan-file', { name: 'r.png', mimeType: 'image/png', buffer: PNG });
  await s.page.waitForFunction(() => document.querySelector('#rf-scan-msg').textContent.includes('読み取れませんでした'), null, { timeout: 5000 }).catch(() => {});
  check('読み取れないときは知らせて手入力できる', (await text(s.page, '#rf-scan-msg')).includes('読み取れませんでした') && (await s.page.locator('.rf-row').count()) === 1 && (await s.page.isEnabled('#rf-save')));
  await s.context.close();

  s = await open(seedDocs, { sampleError: 'rate_limited' });
  await total(s.page, '3,226円');
  await openForm(s.page);
  await s.page.setInputFiles('#rf-scan-file', { name: 'r.png', mimeType: 'image/png', buffer: PNG });
  await s.page.waitForFunction(() => document.querySelector('#rf-scan-msg').textContent.includes('時間をおいて'), null, { timeout: 5000 }).catch(() => {});
  check('使いすぎのときは時間をおくよう伝える', (await text(s.page, '#rf-scan-msg')).includes('時間をおいて') && (await s.page.isEnabled('#rf-scan')));
  check('エラーなし（読み取り失敗）', s.errors.length === 0, s.errors.join(' | '));
  await s.context.close();

  s = await open(seedDocs, { noImages: true });
  await total(s.page, '3,226円');
  await openForm(s.page);
  check('写真を送れない環境では読み取りを出さない', !(await s.page.isVisible('#rf-scan')));
  await s.context.close();
}

async function readOnly() {
  let s = await open(seedDocs, { canWrite: false });
  check('見るだけでも記録は見える', await total(s.page, '3,226円'));
  await s.page.waitForFunction(() => document.body.classList.contains('readonly') && !document.querySelector('#notice').hidden);
  check('見るだけのときは入力ボタンを出さない', !(await s.page.isVisible('#add-receipt')) && !(await s.page.isVisible('#open-settings')));
  check('見るだけと知らせる', (await text(s.page, '#notice')).includes('見るだけ'));
  await s.page.click('button.day[data-date="2026-12-03"]');
  check('空の日を押してもスタンプは開かない', (await s.page.locator('#day-menu[open]').count()) === 0);
  await s.page.click('button.day[data-date="2026-12-01"]');
  await s.page.waitForSelector('#receipt-list[open]');
  check('レシートの中身は見られるが編集は出ない', (await text(s.page, '#receipt-list')).includes('713円') && !(await s.page.isVisible('.edit-receipt')) && !(await s.page.isVisible('#rl-add')));
  await shot(s.page, 'c3-readonly');
  check('エラーなし（見るだけ）', s.errors.length === 0, s.errors.join(' | '));
  await s.context.close();

  s = await open(seedDocs, { noDb: true });
  await s.page.waitForFunction(() => document.querySelector('#notice').textContent.includes('読み込めません'), null, { timeout: 5000 }).catch(() => {});
  check('保存先につながらないときは知らせる', (await text(s.page, '#notice')).includes('読み込めません') && !(await s.page.isVisible('#add-receipt')));
  check('エラーなし（つながらない）', s.errors.length === 0, s.errors.join(' | '));
  await s.context.close();

  s = await open({});
  await s.page.waitForFunction(() => !document.body.classList.contains('readonly'));
  check('まだ何もない共有先でも開ける', (await text(s.page, '#month-total')).includes('0円') && (await s.page.isVisible('#add-receipt')));
  check('開いただけでは何も書かない', Object.keys(await docs(s.page)).length === 0);
  await s.context.close();
}

try {
  await sharing();
  await scanning();
  await readOnly();
} catch (e) {
  failed += 1;
  console.log('FAIL 例外: ' + (e.stack || e));
} finally {
  await browser.close();
  server.kill();
}
console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
