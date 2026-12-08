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
  check('スタンプは自動では付かない', (await page.locator('.stamp').count()) === 0);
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

const openForm = async (page) => { await page.click('#add-receipt'); await page.waitForSelector('#receipt-form[open]'); };
const formOpen = (page) => page.locator('#receipt-form[open]').count().then((n) => n === 1);

async function receipts() {
  const { context, page, errors } = await open(seed);

  await openForm(page);
  check('日付の初期値は今日', (await page.inputValue('#rf-date')) === '2026-12-07');
  check('最初は1行', (await page.locator('.rf-row').count()) === 1);
  await page.selectOption('#rf-store', 'ハローズ');
  await page.check('#rf-tax-exclusive');
  await page.fill('.rf-row .rf-name', '卵');
  await page.fill('.rf-row .rf-amount', '１９８');
  check('合計は税込で表示', (await text(page, '#rf-total')).includes('213円'), await text(page, '#rf-total'));
  await shot(page, '6-form');
  await page.click('#rf-save');
  check('保存すると閉じる', !(await formOpen(page)));
  const d7 = await text(page, 'button.day[data-date="2026-12-07"]');
  check('税抜198円は税込213円で記録', d7.includes('213円') && d7.includes('ハローズ'), d7);
  check('月の合計が増える', (await text(page, '#month-total')).includes('3,439円'));

  await page.reload();
  await page.waitForSelector('#month-label');
  check('読み込み直しても残る', (await text(page, '#month-total')).includes('3,439円'));

  await openForm(page);
  await page.selectOption('#rf-store', 'ハローズ');
  check('税抜の設定をお店ごとに覚える', await page.isChecked('#rf-tax-exclusive'));
  await page.selectOption('#rf-store', 'レディ');
  check('別のお店では税抜オフ', !(await page.isChecked('#rf-tax-exclusive')));
  await page.selectOption('.rf-row .rf-category', 'daily');
  await page.fill('.rf-row .rf-name', '卵');
  await page.waitForSelector('.rf-suggest button');
  check('品名の候補が出る', (await text(page, '.rf-suggest button >> nth=0')).includes('卵'));
  await page.click('.rf-suggest button >> nth=0');
  check('候補を選ぶと分類が入る', (await page.inputValue('.rf-row .rf-category')) === 'food');
  await page.click('#rf-save');
  check('金額が空だと保存しない', await formOpen(page));
  check('金額の注意が出る', (await text(page, '#rf-msg')).includes('金額を入れてください'));
  await page.click('#rf-add-row');
  check('行を追加できる', (await page.locator('.rf-row').count()) === 2);
  await page.click('#rf-cancel');
  check('やめると何も増えない', (await text(page, '#month-total')).includes('3,439円'));

  // 新しいお店・品名なし（まとめ）
  await openForm(page);
  await page.selectOption('#rf-store', '__new__');
  await page.click('#rf-save');
  check('お店の名前が空だと保存しない', await formOpen(page));
  await page.fill('#rf-new-store', 'コスモス');
  await page.selectOption('.rf-row .rf-category', 'daily');
  await page.fill('.rf-row .rf-amount', '1,000');
  await page.click('#rf-save');
  check('新しいお店で保存', (await text(page, '#month-total')).includes('4,439円'), await text(page, '#month-total'));
  await goScreen(page, 2, '#screen-summary');
  check('品名なしは「まとめ」', (await text(page, '#screen-summary')).includes('まとめ'));
  await goScreen(page, 3, '#screen-stores');
  check('お店が増える', (await text(page, '#screen-stores')).includes('コスモス'));
  await page.click('.store-row[data-store="ハローズ"]');
  await page.waitForSelector('#receipt-list[open]');
  check('お店のレシート一覧', (await page.locator('#receipt-list .receipt').count()) === 4, String(await page.locator('#receipt-list .receipt').count()));
  await shot(page, '7-receipts');
  await page.click('#rl-close');
  await goScreen(page, 0, '#screen-calendar');

  // レシート詳細 → 編集で別の月へ
  await page.click('button.day[data-date="2026-12-07"]');
  await page.waitForSelector('#receipt-list[open]');
  const detail = await text(page, '#receipt-list');
  check('レシートの中身が見られる', detail.includes('ハローズ') && detail.includes('卵') && detail.includes('213円') && detail.includes('コスモス'), detail);
  await page.click('#receipt-list .receipt:has-text("卵") .edit-receipt');
  await page.waitForSelector('#receipt-form[open]');
  check('編集では税込の金額が入っている', (await page.inputValue('.rf-row .rf-amount')) === '213');
  check('編集では税抜の切り替えを出さない', !(await page.isVisible('#rf-tax-exclusive')));
  await page.fill('#rf-date', '2026-11-20');
  await page.click('#rf-save');
  check('別の月に動かすと今月から減る', (await text(page, '#month-total')).includes('4,226円'), await text(page, '#month-total'));
  await page.click('#month-prev');
  check('動かした先の月に出る', (await text(page, '#month-total')).includes('213円') && (await text(page, 'button.day[data-date="2026-11-20"]')).includes('213円'));

  // 削除（2回押して確定）
  await page.click('button.day[data-date="2026-11-20"]');
  await page.click('#receipt-list .edit-receipt');
  await page.waitForSelector('#receipt-form[open]');
  await page.click('#rf-delete');
  check('1回押しただけでは消えない', await formOpen(page));
  await page.click('#rf-delete');
  check('削除すると消える', !(await formOpen(page)) && (await text(page, '#month-total')).includes('0円'));

  // 記録のない日をタップすると、その日付で入力が開く
  await page.click('button.day[data-date="2026-11-10"]');
  await page.click('#dm-receipt');
  await page.waitForSelector('#receipt-form[open]');
  check('空の日からレシート入力を選ぶとその日で入力', (await page.inputValue('#rf-date')) === '2026-11-10');
  await page.click('#rf-cancel');
  check('横にはみ出さない（入力後）', (await page.evaluate(() => document.documentElement.scrollWidth)) <= 393);
  check('エラーなし（レシート）', errors.length === 0, errors.join(' | '));
  await context.close();
}

async function settings() {
  const { context, page, errors } = await open(seed);
  await page.click('#open-settings');
  await page.waitForSelector('#settings[open]');
  check('分類は5つ', (await page.locator('.cat-row').count()) === 5);
  await page.click('#cat-add');
  check('分類を追加できる', (await page.locator('.cat-row').count()) === 6);
  await page.fill('.cat-row >> nth=5 >> .cat-name', '本');
  await page.dispatchEvent('.cat-row >> nth=5 >> .cat-name', 'change');
  check('新しい分類の税率は10%', (await page.inputValue('.cat-row >> nth=5 >> .cat-rate')) === '10');
  await page.fill('.cat-row >> nth=0 >> .cat-name', '');
  await page.dispatchEvent('.cat-row >> nth=0 >> .cat-name', 'change');
  check('空の名前は元に戻る', (await page.inputValue('.cat-row >> nth=0 >> .cat-name')) === '食品');
  await shot(page, '8-settings');

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup-export')]);
  check('書き出しのファイル名', download.suggestedFilename() === 'kakeibo-2026-12-07.json', download.suggestedFilename());
  const backup = fs.readFileSync(await download.path(), 'utf8');
  check('書き出しの中身', JSON.parse(backup).receipts.length === 4 && JSON.parse(backup).categories.length === 6);
  await page.click('#st-close');

  check('日ごとの表に列が増える', (await text(page, '#screen-daily thead')).includes('本'));
  await openForm(page);
  check('入力の分類に出る', (await text(page, '.rf-row .rf-category')).includes('本'));
  await page.selectOption('.rf-row .rf-category', { label: '本' });
  await page.fill('.rf-row .rf-amount', '1200');
  await page.click('#rf-save');
  check('新しい分類で記録できる', (await text(page, '#month-total')).includes('4,426円'));

  await page.click('#open-settings');
  await page.setInputFiles('#backup-import', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('abc') });
  await page.waitForFunction(() => document.querySelector('#settings-msg').textContent !== '');
  check('壊れたファイルは読み込まない', (await text(page, '#settings-msg')).includes('読み込めませんでした'), await text(page, '#settings-msg'));
  check('壊れたファイルでデータは変わらない', (await text(page, '#month-total')).includes('4,426円'));
  check('置き換えボタンは出ない', !(await page.isVisible('#backup-confirm')));

  await page.setInputFiles('#backup-import', { name: 'kakeibo.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await page.waitForSelector('#backup-confirm:not([hidden])');
  check('確認するまで置き換えない', (await text(page, '#month-total')).includes('4,426円'));
  await page.click('#backup-confirm');
  check('バックアップを読み込むと元に戻る', (await text(page, '#month-total')).includes('3,226円'), await text(page, '#month-total'));
  await page.click('#st-close');
  await page.reload();
  await page.waitForSelector('#month-label');
  check('読み込んだ内容が保存されている', (await text(page, '#month-total')).includes('3,226円') && (await text(page, '#screen-daily thead')).includes('本'));
  check('エラーなし（設定）', errors.length === 0, errors.join(' | '));
  await context.close();
}

async function installable() {
  const { context, page, errors } = await open(seed);
  check('manifest がある', (await page.locator('link[rel="manifest"]').count()) === 1);
  check('検索に出さない設定', (await page.locator('meta[name="robots"][content="noindex"]').count()) === 1);
  check('ホーム画面用アイコン', (await page.locator('link[rel="apple-touch-icon"]').count()) === 1);
  const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel="manifest"]').href)).json()).catch(() => null);
  check('manifest の中身', manifest?.name === '家計簿' && manifest?.display === 'standalone' && manifest?.start_url === './', JSON.stringify(manifest));
  const icon = await page.evaluate(async () => (await fetch('icon-180.png')).headers.get('content-type')).catch(() => '');
  check('アイコン画像がある', icon === 'image/png', String(icon));
  const active = await page.evaluate(() => Promise.race([
    navigator.serviceWorker.ready.then(() => true),
    new Promise((r) => setTimeout(() => r(false), 5000)),
  ]));
  check('オフライン用の仕組みが有効', active);
  await context.setOffline(true);
  const reloaded = await page.reload().then(() => true, () => false);
  check('電波がなくても開ける', reloaded && (await page.locator('#month-label').count()) === 1 && (await text(page, '#month-total')).includes('3,226円'));
  await context.setOffline(false);
  check('エラーなし（オフライン）', errors.length === 0, errors.join(' | '));
  await context.close();
}

async function safety() {
  // 保存に失敗したら、閉じずに知らせる
  let { context, page, errors } = await open(seed);
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('quota'); }; });
  await openForm(page);
  await page.fill('.rf-row .rf-amount', '500');
  await page.click('#rf-save');
  check('保存に失敗したら入力を閉じない', await formOpen(page));
  check('保存の失敗を知らせる', (await text(page, '#rf-msg')).includes('保存できませんでした'), await text(page, '#rf-msg'));
  await page.click('#rf-cancel');
  check('保存できなかった分は画面に出さない', (await text(page, '#month-total')).includes('3,226円'), await text(page, '#month-total'));
  await context.close();

  // 保存内容が読めないとき
  ({ context, page, errors } = await open(null));
  await page.evaluate((k) => localStorage.setItem(k, '{bad'), KEY);
  await page.reload();
  await page.waitForSelector('#month-label');
  check('読めない記録があると知らせる', (await page.isVisible('#notice')) && (await text(page, '#notice')).includes('読み込めませんでした'));
  check('読めない記録を退避する', (await page.evaluate((k) => localStorage.getItem(k + '-broken'), KEY)) === '{bad');
  check('エラーなし（読めない記録）', errors.length === 0, errors.join(' | '));
  await context.close();

  // 開いたまま日付が変わったとき
  ({ context, page, errors } = await open(seed));
  await page.evaluate(() => { history.replaceState(null, '', '?today=2026-12-08'); document.dispatchEvent(new Event('visibilitychange')); });
  check('日付が変わると今日の印が動く', (await page.locator('button.day.today').getAttribute('data-date')) === '2026-12-08');
  await page.evaluate(() => history.replaceState(null, '', '?today=2027-01-01'));
  await openForm(page);
  check('入力の日付は開いた時点の今日', (await page.inputValue('#rf-date')) === '2027-01-01');
  await page.click('#rf-cancel');
  check('月が変わったら今月の表示に移る', (await text(page, '#month-label')) === '2027年1月');
  await context.close();

  // 大きな金額
  const big = structuredClone(seed);
  big.receipts.push({ id: 'rb', date: '2026-12-10', store: 'ハローズ', items: [item('旅行', 'special', 1234567)] });
  ({ context, page, errors } = await open(big));
  const cut = await page.locator('.day .amount').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).length);
  check('大きな金額もカレンダーで切れない', cut === 0 && (await text(page, 'button.day[data-date="2026-12-10"]')).includes('1,234,567円'), String(cut));
  await shot(page, '9-big');
  await context.close();
}

const openDayMenu = async (page, date) => { await page.click(`button.day[data-date="${date}"]`); await page.waitForSelector('#day-menu[open]'); };
const menuOpen = (page) => page.locator('#day-menu[open]').count().then((n) => n === 1);
const stampOn = (page, date) => page.locator(`button.day[data-date="${date}"] .stamp`).allInnerTexts().then((a) => a.join(''));

async function stamps() {
  const { context, page, errors } = await open(seed);
  await openDayMenu(page, '2026-12-03');
  check('日付が見出しに出る', (await text(page, '#dm-title')).includes('12月3日'));
  check('スタンプを6つ以上から選べる', (await page.locator('.stamp-choice').count()) >= 6);
  check('押していない日は「消す」を出さない', !(await page.isVisible('#dm-clear')));
  await shot(page, '10-stamps');
  const first = await text(page, '.stamp-choice >> nth=0');
  await page.click('.stamp-choice >> nth=0');
  check('スタンプを選ぶと閉じる', !(await menuOpen(page)));
  check('選んだスタンプが付く', (await stampOn(page, '2026-12-03')) === first, await stampOn(page, '2026-12-03'));
  check('ほかの日には付かない', (await page.locator('.stamp').count()) === 1);
  await page.reload();
  await page.waitForSelector('#month-label');
  check('スタンプは読み込み直しても残る', (await stampOn(page, '2026-12-03')) === first);

  await openDayMenu(page, '2026-12-03');
  check('今のスタンプに印が付く', (await page.getAttribute('.stamp-choice >> nth=0', 'aria-pressed')) === 'true');
  const second = await text(page, '.stamp-choice >> nth=1');
  await page.click('.stamp-choice >> nth=1');
  check('スタンプを変えられる', (await stampOn(page, '2026-12-03')) === second && second !== first);

  await openDayMenu(page, '2026-12-03');
  await page.click('#dm-clear');
  check('スタンプを消せる', !(await menuOpen(page)) && (await page.locator('.stamp').count()) === 0);

  // スタンプを押した日にレシートを入れると、スタンプより記録を見せる
  await openDayMenu(page, '2026-12-04');
  await page.click('.stamp-choice >> nth=2');
  await openDayMenu(page, '2026-12-04');
  await page.click('#dm-receipt');
  await page.waitForSelector('#receipt-form[open]');
  check('メニューからその日のレシート入力へ', (await page.inputValue('#rf-date')) === '2026-12-04' && !(await menuOpen(page)));
  await page.fill('.rf-row .rf-amount', '100');
  await page.click('#rf-save');
  check('買い物をした日はスタンプを出さない', (await stampOn(page, '2026-12-04')) === '' && (await text(page, 'button.day[data-date="2026-12-04"]')).includes('100円'));
  check('エラーなし（スタンプ）', errors.length === 0, errors.join(' | '));
  await context.close();
}

try {
  await screens();
  await pace();
  await empty();
  await receipts();
  await settings();
  await installable();
  await safety();
  await stamps();
} catch (e) {
  failed += 1;
  console.log('FAIL 例外: ' + (e.stack || e));
} finally {
  await browser.close();
  server.kill();
}
console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
