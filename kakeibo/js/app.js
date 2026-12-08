// 画面の描画とイベント。データが変わるたびに render() で全部描き直す。
import {
  dayTotals, dailyTable, monthSummary, storeSummary, paceList, noMoneyDays, stampFor, daysInMonth,
} from './logic.js';
import { load } from './store.js';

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
export const state = { data: load(), ym: today.slice(0, 7), today };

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
  const stamps = new Set(noMoneyDays(receipts, state.ym, state.today));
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
      !t && stamps.has(date) && h('span', { class: 'stamp', title: 'ノーマネーデー' }, stampFor(date)),
    ));
  }
  while (cells.length % 7 !== 0) cells.push(h('div', { class: 'cal-blank' }));

  const weekdays = ['日', '月', '火', '水', '木', '金', '土'].map((w, i) => h('div', { class: i === 0 ? 'sun' : i === 6 ? 'sat' : '' }, w));
  $('#screen-calendar').replaceChildren(
    h('div', { class: 'weekdays' }, weekdays),
    h('div', { class: 'cal-grid' }, cells),
    h('p', { class: 'cal-note' }, 'スタンプはお金を使わなかった日（ノーマネーデー）'),
  );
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

render();
markCurrent();
