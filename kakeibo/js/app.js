// 画面の描画とイベント。データが変わるたびに render() で全部描き直す。
import {
  dayTotals, dailyTable, monthSummary, storeSummary, paceList, STAMPS, daysInMonth,
  parseAmount, addTax, receiptTotal, suggestItems, scanPrompt, receiptFromScan,
} from './logic.js';
import { defaultData, loadResult, save, newId, validateBackup, exportText } from './store.js';
import { createCloudBackend } from './cloud.js';

const $ = (sel) => document.querySelector(sel);
const pad = (n) => String(n).padStart(2, '0');
const yen = (n) => n.toLocaleString('ja-JP') + '円';
const num = (n) => (n ? n.toLocaleString('ja-JP') : '');
const shortDate = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

function todayString() {
  const forced = new URLSearchParams(location.search).get('today');
  if (forced && /^\d{4}-\d{2}-\d{2}$/.test(forced)) return forced;
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 要素を作る小さな道具。文字は必ず textContent で入れる。
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

const today = todayString();
// canWrite: 書き込んでよい状態か（共有モードでは、最新の内容を確認できてから true になる）
export const state = { data: defaultData(), ym: today.slice(0, 7), today, canWrite: false };
// 保存先。スマホの中（ふつうのページ）か、共有（Claude のページの中）かを init() で決める。
let backend = null;

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

const hasMonthData = () => state.data.receipts.some((r) => r.date.startsWith(state.ym + '-'));
const emptyNote = (text = 'まだ記録がありません') => h('p', { class: 'empty' }, text);
const title = (text) => h('h2', { class: 'screen-title' }, text);

function renderHeader() {
  const [y, m] = state.ym.split('-').map(Number);
  $('#month-label').textContent = `${y}年${m}月`;
  const { grand } = dailyTable(state.data.receipts, state.ym, state.data.categories);
  $('#month-total').textContent = `合計 ${yen(grand)}`;
}

function renderCalendar() {
  const { receipts } = state.data;
  const totals = dayTotals(receipts, state.ym);
  const { stamps } = state.data;
  const [y, m] = state.ym.split('-').map(Number);
  const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();

  const cells = [];
  for (let i = 0; i < firstWeekday; i++) cells.push(h('div', { class: 'cal-blank' }));
  for (let d = 1; d <= daysInMonth(state.ym); d++) {
    const date = `${state.ym}-${pad(d)}`;
    const wd = (firstWeekday + d - 1) % 7;
    const t = totals[date];
    const cls = ['day', wd === 0 && 'sun', wd === 6 && 'sat', date === state.today && 'today'].filter(Boolean).join(' ');
    cells.push(h('button', { class: cls, type: 'button', dataset: { date } },
      h('span', { class: 'num' }, d),
      t && h('span', { class: 'store' }, t.stores.length === 1 ? t.stores[0] : `${t.stores.length}件`),
      t && h('span', { class: 'amount' }, yen(t.total)),
      !t && stamps[date] && h('span', { class: 'stamp', title: 'ノーマネーデー' }, stamps[date]),
    ));
  }
  while (cells.length % 7 !== 0) cells.push(h('div', { class: 'cal-blank' }));

  const weekdays = ['日', '月', '火', '水', '木', '金', '土'].map((w, i) => h('div', { class: i === 0 ? 'sun' : i === 6 ? 'sat' : '' }, w));
  $('#screen-calendar').replaceChildren(
    h('div', { class: 'weekdays' }, weekdays),
    h('div', { class: 'cal-grid' }, cells),
    h('p', { class: 'cal-note' }, '記録のない日をタップすると、ノーマネーデーのスタンプを押せます'),
  );
  // 大きな金額がマスで切れないよう、入るまで文字を小さくする
  for (const el of $('#screen-calendar').querySelectorAll('.amount')) {
    for (let size = 9.5; el.scrollWidth > el.clientWidth && size >= 6; size -= 0.5) el.style.fontSize = `${size}px`;
  }
}

function renderDaily() {
  const el = $('#screen-daily');
  if (!hasMonthData()) return el.replaceChildren(title('日ごとの表'), emptyNote());
  const { categories, receipts } = state.data;
  const t = dailyTable(receipts, state.ym, categories);
  const head = h('tr', {}, h('th', { class: 'd' }, '日'), categories.map((c) => h('th', {}, c.name)), h('th', {}, '計'));
  const body = t.rows.map((row) => h('tr', {},
    h('th', { class: 'd' }, `${Number(row.date.slice(8, 10))}日`),
    categories.map((c) => h('td', {}, num(row.cells[c.id]))),
    h('td', {}, num(row.total)),
  ));
  const foot = h('tr', {}, h('th', { class: 'd' }, '月計'), categories.map((c) => h('td', {}, num(t.totals[c.id]))), h('td', {}, num(t.grand)));
  el.replaceChildren(
    title('日ごとの表'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'daily' }, h('thead', {}, head), h('tbody', {}, body), h('tfoot', {}, foot))),
  );
}

function renderSummary() {
  const el = $('#screen-summary');
  if (!hasMonthData()) return el.replaceChildren(title('1か月の合計'), emptyNote());
  const groups = monthSummary(state.data.receipts, state.ym, state.data.categories);
  el.replaceChildren(title('1か月の合計'), ...groups.map((g) => h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('span', { class: 'name' }, g.name), h('span', { class: 'yen' }, yen(g.total))),
    h('ul', { class: 'rows' }, g.items.map((it) => h('li', {}, h('span', { class: 'name' }, it.name), h('span', { class: 'yen' }, yen(it.total))))),
  )));
}

function renderStores() {
  const el = $('#screen-stores');
  if (!hasMonthData()) return el.replaceChildren(title('お店ごと'), emptyNote());
  const list = storeSummary(state.data.receipts, state.ym);
  el.replaceChildren(title('お店ごと'), h('div', { class: 'card' }, list.map((s) => h('button', { class: 'row-button store-row', type: 'button', dataset: { store: s.store } },
    h('span', { class: 'name' }, s.store),
    h('span', { class: 'right' }, h('span', { class: 'yen' }, yen(s.total)), h('span', { class: 'sub' }, `${s.visits}回`)),
  ))));
}

function renderPace() {
  const el = $('#screen-pace');
  const list = paceList(state.data.receipts);
  if (list.length === 0) return el.replaceChildren(title('買うペース'), emptyNote('3回以上買った品物がここに出ます'));
  el.replaceChildren(title('買うペース'), h('div', { class: 'card' }, h('ul', { class: 'rows' }, list.map((p) => h('li', {},
    h('span', { class: 'name' }, p.name),
    h('span', { class: 'right' }, h('span', { class: 'yen' }, p.intervalDays < 1 ? '毎日' : `約${p.intervalDays}日ごと`), h('span', { class: 'sub' }, `前回 ${shortDate(p.lastDate)}`)),
  )))));
}

export function render() {
  renderHeader();
  renderCalendar();
  renderDaily();
  renderSummary();
  renderStores();
  renderPace();
}

// 横スライドと下の現在位置
const slides = $('#slides');
const dots = [...document.querySelectorAll('#dots button')];
function markCurrent() {
  const index = Math.round(slides.scrollLeft / slides.clientWidth);
  dots.forEach((b, i) => (i === index ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
}
slides.addEventListener('scroll', markCurrent, { passive: true });
dots.forEach((b) => b.addEventListener('click', () => {
  slides.scrollTo({ left: Number(b.dataset.index) * slides.clientWidth, behavior: 'smooth' });
}));

$('#month-prev').addEventListener('click', () => { state.ym = shiftMonth(state.ym, -1); render(); });
$('#month-next').addEventListener('click', () => { state.ym = shiftMonth(state.ym, 1); render(); });

// ---- レシートの一覧（日またはお店をタップ） ----
const NEW_STORE = '__new__';
const listDialog = $('#receipt-list');
const formDialog = $('#receipt-form');
const categoryName = (id) => state.data.categories.find((c) => c.id === id)?.name ?? '';
const longDate = (date) => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
let listFilter = null; // { date } か { store }

let SAVE_FAILED = '保存できませんでした。iPhoneの空き容量を確認してください。';

function showNotice(text) {
  $('#notice').textContent = text;
  $('#notice').hidden = false;
}
function hideNotice() {
  $('#notice').hidden = true;
}
function setWritable(value) {
  state.canWrite = value;
  document.body.classList.toggle('readonly', !value);
}

// データを変えて保存する。保存できなければ変える前に戻して false を返す。
async function change(mutate) {
  if (!state.canWrite || !backend) return false;
  const before = structuredClone(state.data);
  mutate();
  const after = state.data;
  render();
  try {
    await backend.persist(before, after);
    return true;
  } catch {
    state.data = before;
    render();
    return false;
  }
}

// 保存が終わるまでボタンを押せなくする（二重に保存しないため）
async function whileBusy(button, work) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    await work();
  } finally {
    button.disabled = false;
  }
}

// アプリを開いたまま日付が変わったときに、今日を取り直す
function refreshToday() {
  const now = todayString();
  if (now === state.today) return;
  if (state.ym === state.today.slice(0, 7)) state.ym = now.slice(0, 7);
  state.today = now;
  render();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshToday(); });
window.addEventListener('pageshow', refreshToday);

function renderReceiptList() {
  const { date, store } = listFilter;
  const list = state.data.receipts
    .filter((r) => (date ? r.date === date : r.store === store && r.date.startsWith(state.ym + '-')))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  $('#rl-title').textContent = date ? longDate(date) : store;
  $('#rl-add').hidden = !date;
  $('#rl-body').replaceChildren(...(list.length === 0 ? [emptyNote()] : list.map((r) => h('div', { class: 'card receipt' },
    h('div', { class: 'card-head' }, h('span', { class: 'name' }, r.store), h('span', { class: 'sub' }, longDate(r.date))),
    h('ul', { class: 'rows' }, r.items.map((it) => h('li', {},
      h('span', { class: 'name' }, it.name || 'まとめ', ' ', h('span', { class: 'sub' }, categoryName(it.categoryId))),
      h('span', { class: 'yen' }, yen(it.amount)),
    ))),
    h('div', { class: 'receipt-foot' },
      h('button', { class: 'btn edit-receipt', type: 'button', onclick: () => { listDialog.close(); openForm({ receipt: r }); } }, '編集'),
      h('span', { class: 'yen' }, `合計 ${yen(receiptTotal(r))}`),
    ),
  ))));
}

function openList(filter) {
  listFilter = filter;
  renderReceiptList();
  listDialog.showModal();
}

$('#rl-close').addEventListener('click', () => listDialog.close());
$('#rl-add').addEventListener('click', () => { listDialog.close(); openForm({ date: listFilter.date }); });

$('#screen-calendar').addEventListener('click', (e) => {
  const day = e.target.closest('button.day');
  if (!day) return;
  const { date } = day.dataset;
  if (state.data.receipts.some((r) => r.date === date)) openList({ date });
  else if (state.canWrite) openDayMenu(date);
});
$('#screen-stores').addEventListener('click', (e) => {
  const row = e.target.closest('.store-row');
  if (row) openList({ store: row.dataset.store });
});

// ---- 記録のない日のメニュー（スタンプを押す・レシートを入力） ----
const dayMenu = $('#day-menu');
let menuDate = null;

async function setStamp(stamp) {
  const date = menuDate;
  dayMenu.close();
  const saved = await change(() => {
    if (stamp) state.data.stamps[date] = stamp;
    else delete state.data.stamps[date];
  });
  if (!saved) showNotice(SAVE_FAILED);
}

function openDayMenu(date) {
  menuDate = date;
  const current = state.data.stamps[date];
  $('#dm-title').textContent = longDate(date);
  $('#dm-stamps').replaceChildren(...STAMPS.map((st) => h('button', {
    class: 'stamp-choice', type: 'button', 'aria-pressed': String(st === current), 'aria-label': `スタンプ ${st}`, onclick: () => setStamp(st),
  }, st)));
  $('#dm-clear').hidden = !current;
  dayMenu.showModal();
}

$('#dm-close').addEventListener('click', () => dayMenu.close());
$('#dm-clear').addEventListener('click', () => setStamp(null));
$('#dm-receipt').addEventListener('click', () => { dayMenu.close(); openForm({ date: menuDate }); });

// ---- レシートの入力・編集 ----
let editingId = null;
let deleteArmed = false;
const rowsEl = $('#rf-rows');
const isTaxExclusive = () => !editingId && $('#rf-tax-exclusive').checked;
const taxRateOf = (categoryId) => state.data.categories.find((c) => c.id === categoryId)?.taxRate ?? 0;
const finalAmount = (amount, categoryId) => (isTaxExclusive() ? addTax(amount, taxRateOf(categoryId)) : amount);

function addRow(item) {
  const lastCategory = rowsEl.querySelector('.rf-row:last-child .rf-category')?.value;
  const name = h('input', { class: 'rf-name', type: 'text', placeholder: '品名', maxlength: '20', autocomplete: 'off', 'aria-label': '品名' });
  const category = h('select', { class: 'rf-category', 'aria-label': '分類' }, state.data.categories.map((c) => h('option', { value: c.id }, c.name)));
  const amount = h('input', { class: 'rf-amount', type: 'text', inputmode: 'numeric', placeholder: '金額', autocomplete: 'off', 'aria-label': '金額' });
  const suggest = h('div', { class: 'rf-suggest' });
  const row = h('div', { class: 'rf-row' }, name, category, amount,
    h('button', { class: 'rf-remove', type: 'button', 'aria-label': 'この行を消す', onclick: () => { row.remove(); if (!rowsEl.children.length) addRow(); updateTotal(); } }, '×'),
    suggest);
  name.value = item?.name ?? '';
  category.value = item?.categoryId ?? lastCategory ?? state.data.categories[0].id;
  amount.value = item ? String(item.amount) : '';

  const showSuggest = () => {
    const list = suggestItems(state.data.receipts, name.value.trim());
    suggest.replaceChildren(...list.map((s) => h('button', { type: 'button', onclick: () => {
      name.value = s.name;
      if (state.data.categories.some((c) => c.id === s.categoryId)) category.value = s.categoryId;
      suggest.replaceChildren();
      updateTotal();
      amount.focus();
    } }, s.name)));
  };
  name.addEventListener('input', showSuggest);
  name.addEventListener('focus', showSuggest);
  amount.addEventListener('focus', () => suggest.replaceChildren());
  amount.addEventListener('input', updateTotal);
  category.addEventListener('change', updateTotal);
  rowsEl.append(row);
  return row;
}

function updateTotal() {
  let total = 0;
  for (const row of rowsEl.children) {
    const amount = parseAmount(row.querySelector('.rf-amount').value);
    if (amount) total += finalAmount(amount, row.querySelector('.rf-category').value);
  }
  $('#rf-total').textContent = `合計 ${yen(total)}`;
  // 写真から読み取ったときは、レシートに書いてあった合計と比べる
  let note = '';
  if (scanTotal !== null) {
    note = total === scanTotal
      ? `✓ レシートの合計（${yen(scanTotal)}）と同じです`
      : `レシートの合計は ${yen(scanTotal)} です。入力の合計と ${yen(Math.abs(total - scanTotal))} ちがいます`;
  }
  $('#rf-check').textContent = note;
}

function syncStore() {
  const value = $('#rf-store').value;
  $('#rf-new-store-field').hidden = value !== NEW_STORE;
  $('#rf-tax-exclusive').checked = !editingId && (state.data.stores.find((s) => s.name === value)?.taxExclusive ?? false);
  updateTotal();
}

function openForm({ receipt = null, date = null } = {}) {
  refreshToday();
  editingId = receipt?.id ?? null;
  deleteArmed = false;
  $('#rf-title').textContent = receipt ? 'レシートを編集' : 'レシートを入力';
  $('#rf-date').value = receipt?.date ?? date ?? state.today;
  const names = state.data.stores.map((s) => s.name);
  if (receipt && !names.includes(receipt.store)) names.push(receipt.store);
  $('#rf-store').replaceChildren(...names.map((n) => h('option', { value: n }, n)), h('option', { value: NEW_STORE }, '＋ 新しいお店'));
  $('#rf-store').value = receipt?.store ?? names[0] ?? NEW_STORE;
  $('#rf-new-store').value = '';
  $('#rf-tax-field').hidden = Boolean(receipt);
  $('#rf-delete').hidden = !receipt;
  $('#rf-delete').textContent = '削除';
  $('#rf-msg').textContent = '';
  scanTotal = null;
  $('#rf-scan').hidden = !sample || Boolean(receipt);
  $('#rf-scan-msg').textContent = '';
  rowsEl.replaceChildren();
  if (receipt) receipt.items.forEach((it) => addRow(it));
  else addRow();
  syncStore();
  formDialog.showModal();
}

function readForm() {
  const date = $('#rf-date').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: '日付を入れてください' };
  let store = $('#rf-store').value;
  if (store === NEW_STORE) {
    store = $('#rf-new-store').value.trim();
    if (!store) return { error: 'お店の名前を入れてください' };
  }
  const items = [];
  for (const row of rowsEl.children) {
    const name = row.querySelector('.rf-name').value.trim();
    const amountText = row.querySelector('.rf-amount').value.trim();
    const categoryId = row.querySelector('.rf-category').value;
    if (!name && !amountText) continue;
    const amount = parseAmount(amountText);
    if (!amount) return { error: '金額を入れてください' };
    items.push({ name, categoryId, amount: finalAmount(amount, categoryId) });
  }
  if (items.length === 0) return { error: '金額を入れてください' };
  return { date, store, items };
}

$('#rf-save').addEventListener('click', () => whileBusy($('#rf-save'), async () => {
  const res = readForm();
  if (res.error) { $('#rf-msg').textContent = res.error; return; }
  const { date, store, items } = res;
  const taxExclusive = $('#rf-tax-exclusive').checked;
  const saved = await change(() => {
    let storeEntry = state.data.stores.find((s) => s.name === store);
    if (!storeEntry) {
      storeEntry = { name: store, taxExclusive: false };
      state.data.stores.push(storeEntry);
    }
    if (editingId) {
      const r = state.data.receipts.find((x) => x.id === editingId);
      Object.assign(r, { date, store, items });
    } else {
      storeEntry.taxExclusive = taxExclusive;
      state.data.receipts.push({ id: newId('r'), date, store, items });
    }
  });
  if (!saved) { $('#rf-msg').textContent = SAVE_FAILED; return; }
  formDialog.close();
}));

$('#rf-delete').addEventListener('click', () => whileBusy($('#rf-delete'), async () => {
  if (!deleteArmed) {
    deleteArmed = true;
    $('#rf-delete').textContent = '本当に削除する';
    return;
  }
  const saved = await change(() => { state.data.receipts = state.data.receipts.filter((r) => r.id !== editingId); });
  if (!saved) { $('#rf-msg').textContent = SAVE_FAILED; return; }
  formDialog.close();
}));

// ---- レシートの写真から読み取る（共有モードで、Claude に写真を見てもらえるときだけ） ----
let sample = null; // Claude に頼む関数。使えないときは null のまま
let scanTotal = null; // 読み取ったレシートに書いてあった合計

const SCAN_MESSAGES = {
  rate_limited: '今は読み取れません。時間をおいてもう一度試すか、手で入力してください。',
  image_rejected: 'この写真は使えませんでした。別の写真で試してください。',
  session_expired: 'Claudeにログインし直してから、もう一度試してください。',
  refused: 'この写真は読み取れませんでした。手で入力してください。',
};
const SCAN_GONE = ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed', 'images_unavailable'];

function fillFromScan(res) {
  $('#rf-date').value = res.date;
  const known = state.data.stores.some((s) => s.name === res.store);
  if (known) $('#rf-store').value = res.store;
  else if (res.store) {
    $('#rf-store').value = NEW_STORE;
    $('#rf-new-store').value = res.store;
  }
  $('#rf-new-store-field').hidden = $('#rf-store').value !== NEW_STORE;
  $('#rf-tax-exclusive').checked = res.taxExclusive;
  rowsEl.replaceChildren();
  res.items.forEach((it) => addRow(it));
  scanTotal = res.total;
  updateTotal();
}

$('#rf-scan').addEventListener('click', () => $('#rf-scan-file').click());
$('#rf-scan-file').addEventListener('change', (e) => whileBusy($('#rf-scan'), async () => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || !sample) return;
  const msg = $('#rf-scan-msg');
  msg.textContent = '読み取り中…（1分ほどかかることがあります）';
  const { categories, stores, receipts } = state.data;
  const knownNames = [...new Set(receipts.flatMap((r) => r.items.map((it) => it.name)).filter(Boolean))].slice(-40);
  let raw;
  try {
    raw = await sample.json(scanPrompt(categories, stores.map((s) => s.name), knownNames, state.today), { images: [file], cache: false });
  } catch (err) {
    if (SCAN_GONE.includes(err?.code)) {
      sample = null;
      $('#rf-scan').hidden = true;
      msg.textContent = '写真の読み取りは使えません。手で入力してください。';
    } else if (err?.code === 'invalid_json') {
      msg.textContent = '読み取れませんでした。もう一度試すか、手で入力してください。';
    } else {
      msg.textContent = SCAN_MESSAGES[err?.code] ?? '読み取れませんでした。もう一度試すか、手で入力してください。';
    }
    return;
  }
  const res = receiptFromScan(raw, categories, state.today);
  if (!res) {
    msg.textContent = '品物を読み取れませんでした。別の写真で試すか、手で入力してください。';
    return;
  }
  fillFromScan(res);
  msg.textContent = '読み取りました。内容を確かめてから「保存」を押してください。';
}));

$('#rf-cancel').addEventListener('click', () => formDialog.close());
$('#rf-add-row').addEventListener('click', () => addRow().querySelector('.rf-name').focus());
$('#rf-store').addEventListener('change', syncStore);
$('#rf-tax-exclusive').addEventListener('change', updateTotal);
$('#add-receipt').addEventListener('click', () => openForm());

// ---- 設定（分類とバックアップ） ----
const settingsDialog = $('#settings');
let pendingBackup = null;

function setSettingsMsg(text) {
  $('#settings-msg').textContent = text;
}

function renderCategories() {
  $('#cat-list').replaceChildren(...state.data.categories.map((c) => {
    const name = h('input', { class: 'cat-name', type: 'text', maxlength: '8', 'aria-label': '分類の名前' });
    name.value = c.name;
    const current = () => state.data.categories.find((x) => x.id === c.id);
    name.addEventListener('change', async () => {
      const v = name.value.trim();
      if (v) setSettingsMsg((await change(() => { current().name = v; })) ? '' : SAVE_FAILED);
      name.value = current()?.name ?? c.name;
    });
    const rate = h('select', { class: 'cat-rate', 'aria-label': '税率' }, [8, 10].map((r) => h('option', { value: r }, `${r}%`)));
    if (![8, 10].includes(c.taxRate)) rate.append(h('option', { value: c.taxRate }, `${c.taxRate}%`));
    rate.value = String(c.taxRate);
    rate.addEventListener('change', async () => {
      setSettingsMsg((await change(() => { current().taxRate = Number(rate.value); })) ? '' : SAVE_FAILED);
      rate.value = String(current()?.taxRate ?? c.taxRate);
    });
    return h('div', { class: 'cat-row' }, name, rate);
  }));
}

function resetBackupUi() {
  pendingBackup = null;
  $('#backup-confirm').hidden = true;
  $('#backup-import').value = '';
}

$('#open-settings').addEventListener('click', () => {
  renderCategories();
  resetBackupUi();
  setSettingsMsg('');
  settingsDialog.showModal();
});
$('#st-close').addEventListener('click', () => settingsDialog.close());

$('#cat-add').addEventListener('click', () => whileBusy($('#cat-add'), async () => {
  const used = state.data.categories.map((c) => /^c(\d+)$/.exec(c.id)).filter(Boolean).map((m) => Number(m[1]));
  const saved = await change(() => { state.data.categories.push({ id: `c${Math.max(0, ...used) + 1}`, name: '新しい分類', taxRate: 10 }); });
  renderCategories();
  if (!saved) { setSettingsMsg(SAVE_FAILED); return; }
  const input = $('#cat-list .cat-row:last-child .cat-name');
  input.focus();
  input.select();
}));

$('#backup-export').addEventListener('click', async () => {
  const filename = `kakeibo-${state.today}.json`;
  const file = new File([exportText(state.data)], filename, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      setSettingsMsg('');
    } catch (e) {
      if (e.name !== 'AbortError') setSettingsMsg('書き出せませんでした');
    }
    return;
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

$('#backup-import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  resetBackupUi();
  if (!file) return;
  let res;
  try {
    res = validateBackup(await file.text());
  } catch {
    res = { ok: false, error: 'ファイルを読めませんでした' };
  }
  if (!res.ok) {
    setSettingsMsg(`読み込めませんでした（${res.error}）。今の記録はそのままです。`);
    return;
  }
  pendingBackup = res.data;
  setSettingsMsg(`レシート${res.data.receipts.length}件のバックアップです。読み込むと今の記録は置き換わります。`);
  $('#backup-confirm').hidden = false;
});

$('#backup-confirm').addEventListener('click', async () => {
  if (!pendingBackup) return;
  const data = pendingBackup;
  const saved = await change(() => { state.data = data; });
  resetBackupUi();
  renderCategories();
  setSettingsMsg(saved ? '読み込みました' : SAVE_FAILED);
});

// ---- 起動: 保存先を決める ----
async function initCloud() {
  document.body.classList.add('cloud');
  SAVE_FAILED = '保存できませんでした。電波の良い所で、もう一度試してください。';
  showNotice('読み込み中…');
  const slow = setTimeout(() => showNotice('まだ読み込めていません。電波の良い所で少しお待ちください。'), 10000);
  const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
  if (!db) {
    clearTimeout(slow);
    showNotice('記録を読み込めません。Claudeにログインしているか確かめてください。');
    return;
  }
  // false = 見るだけの人。null（分からない）のときは入力を出しておく。
  const allowed = (await Promise.resolve(user?.can?.('data.write')).catch(() => null)) !== false;
  backend = createCloudBackend(db, {
    onData: (data) => {
      state.data = data;
      render();
      if (listDialog.open) renderReceiptList();
    },
    onStatus: ({ ready, error }) => {
      if (error) {
        clearTimeout(slow);
        setWritable(false);
        showNotice('記録とつながらなくなりました。このページを開き直してください。');
      } else if (ready) {
        clearTimeout(slow);
        setWritable(allowed);
        if (allowed) hideNotice();
        else showNotice('見るだけの表示です。入力するには、持ち主に「編集者」として招待してもらってください。');
      }
    },
  });
  const s = await window.claude.use('sample');
  const limits = s ? await Promise.resolve(s.limits?.()).catch(() => null) : null;
  if (s && limits?.images) {
    sample = s;
    $('#rf-scan-file').accept = limits.images.mediaTypes.join(',');
  }
}

function initLocal() {
  const loaded = loadResult();
  state.data = loaded.data;
  backend = { persist: async (_before, after) => save(after) };
  setWritable(true);
  if (loaded.problem) {
    showNotice(loaded.problem === 'broken'
      ? '前の記録を読み込めませんでした。記録は消さずに、このiPhoneの中に残してあります。'
      : 'このブラウザでは記録を保存できません。Safariの設定を確認してください。');
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

setWritable(false);
render();
markCurrent();
if (window.claude?.use) initCloud().catch(() => showNotice('記録を読み込めません。このページを開き直してください。'));
else {
  initLocal();
  render();
}
