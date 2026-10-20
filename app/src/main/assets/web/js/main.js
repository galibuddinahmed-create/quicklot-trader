// App shell: top bar, five screens (Chart, Watchlist, Strength, Trades, More), the connect
// screen, the phone's back button and the app going to / coming back from the background.

import { session, loadAuth, saveAuth } from './core/session.js';
import { settings } from './core/settings.js';
import { store, fmtMoney, fmtSigned } from './core/util.js';
import { TF } from './core/time.js';
import { StrengthEngine } from './core/strengthEngine.js';
import { TradeSide } from './ctrader/protocol.js';
import { h, clear, setText, icon, popBack, toast } from './ui/dom.js';
import { bridge, native } from './ui/bridge.js';
import { ChartView, COLORS } from './ui/chart.js';
import { QuickLotCard } from './ui/quicklot.js';
import { TradesView, orderTypeName, orderPrice } from './ui/trades.js';
import { WatchView, pickSymbol } from './ui/watchlist.js';
import { StrengthView } from './ui/strengthView.js';
import { MoreView } from './ui/more.js';
import { ConnectView, OANDA_KEY } from './ui/connect.js';
import { openChartSettings } from './ui/chartSettings.js';
import { openTimeframePicker, pinnedTimeframes } from './ui/timeframes.js';

const MODE_KEY = 'ql.mode';
const SCREENS = [
  { id: 'chart', label: 'Chart', icon: 'chart' },
  { id: 'watch', label: 'Watchlist', icon: 'list' },
  { id: 'strength', label: 'Strength', icon: 'bars' },
  { id: 'trades', label: 'Trades', icon: 'wallet' },
  { id: 'more', label: 'More', icon: 'more' },
];

const app = {
  screen: 'chart',
  sections: {},
  tabs: {},
};
const version = bridge.config().versionName || 'dev';
const strength = new StrengthEngine(session, settings);

// ---- shell ------------------------------------------------------------------------------------

const root = document.getElementById('app');
const topAccount = h('button', { class: 'acct', onclick: () => show('more') });
const topMoney = h('div', { class: 'money' });
const topStatus = h('span', { class: 'dot' });
const topbar = h('header', { class: 'topbar' }, topAccount, topMoney, topStatus);
const screensEl = h('main', { class: 'screens' });
const tabbar = h('nav', { class: 'tabbar' });
for (const s of SCREENS) {
  app.sections[s.id] = h('section', { class: `screen screen-${s.id}` });
  screensEl.append(app.sections[s.id]);
  app.tabs[s.id] = h('button', { class: 'tab', onclick: () => show(s.id) }, icon(s.icon), h('span', {}, s.label));
  tabbar.append(app.tabs[s.id]);
}
const connectEl = h('div', { class: 'connect-screen' });
root.append(topbar, screensEl, tabbar, connectEl);

// chart screen: symbol + timeframes + settings, the chart, the QuickLot card
const symBtn = h('button', { class: 'sym-btn', onclick: () => pickSymbol(session, settings, (s) => openChart(s)) }, h('b', {}, '—'), icon('down', 16));
const tfBar = h('div', { class: 'tfs' });
const chartHead = h('div', { class: 'chart-head' }, symBtn, tfBar,
  h('button', { class: 'icon-btn', 'aria-label': 'Back to the current price', title: 'Back to the current price', onclick: () => chart.resetView() }, icon('target', 20)),
  h('button', { class: 'icon-btn', 'aria-label': 'Indicators', onclick: () => openChartSettings({ settings, chart }) }, icon('gear', 20)));
const chartBox = h('div', { class: 'chart-box' });
const qlBox = h('div', { class: 'ql-box' });
app.sections.chart.append(chartHead, chartBox, qlBox);

const chart = new ChartView(chartBox, { session, settings, strength });
const quicklot = new QuickLotCard(qlBox, { session, settings, chart });
const trades = new TradesView(app.sections.trades, { session, openChart });
const watch = new WatchView(app.sections.watch, { session, settings, openChart });
const strengthView = new StrengthView(app.sections.strength, { session, strength, settings, openChart });
const more = new MoreView(app.sections.more, { session, settings, onLogout: logout, onChartSettings: () => openChartSettings({ settings, chart }), version });
const connect = new ConnectView(connectEl, { onConnect: startSession });
// handle for debugging from the browser console / chrome://inspect
globalThis.QL = { session, settings, strength, chart, quicklot, trades, connect };

/** Pinned timeframes, the open one if it isn't pinned, and "more" for all 21. */
function renderTfs() {
  const cur = TF[settings.v.lastTf] ? settings.v.lastTf : 'M30';
  const ids = pinnedTimeframes(settings);
  renderedTfKey = settings.v.tfBar.join();
  if (!ids.includes(cur)) ids.push(cur);
  clear(tfBar,
    ids.map((id) => h('button', { class: `tf${id === cur ? ' on' : ''}`, onclick: () => setTf(id) }, id)),
    h('button', { class: 'tf more', 'aria-label': 'All timeframes', onclick: () => openTimeframePicker({ settings, current: cur, onPick: setTf }) }, '⋯'));
  tfBar.querySelector('.tf.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

function show(id) {
  app.screen = id;
  for (const s of SCREENS) {
    app.sections[s.id].classList.toggle('active', s.id === id);
    app.tabs[s.id].classList.toggle('on', s.id === id);
  }
  if (id === 'trades') trades.render();
  if (id === 'strength') strengthView.render();
  if (id === 'more') more.render();
  if (id === 'chart') requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

function openChart(sym, tfId) {
  if (!sym) return;
  settings.update((v) => { v.lastSymbol = sym.name; if (tfId) v.lastTf = tfId; });
  setText(symBtn.firstChild, sym.name);
  renderTfs();
  show('chart');
  chart.show(sym, settings.v.lastTf);
  drawTradeLines();
}

function setTf(tfId) {
  if (!chart.sym) return;
  openChart(chart.sym, tfId);
}

// ---- top bar ----------------------------------------------------------------------------------

function renderTop() {
  const s = session;
  const a = s.accountSummary();
  clear(topAccount, s.practice ? h('b', { class: 'badge practice' }, 'PRACTICE') : h('b', { class: 'badge demo' }, 'DEMO'),
    h('span', {}, s.mode === 'live' ? 'live prices' : s.practice ? '' : String(s.account?.traderLogin ?? '')));
  if (a) {
    clear(topMoney,
      h('span', {}, h('small', {}, 'Bal '), fmtMoney(a.balance)),
      h('span', {}, h('small', {}, 'Eq '), fmtMoney(a.equity)),
      a.floating ? h('span', { class: a.floating > 0 ? 'pos' : 'neg' }, fmtSigned(a.floating, 2)) : null);
  } else {
    clear(topMoney);
  }
}

function renderStatus({ status, text } = { status: session.status, text: session.statusText }) {
  topStatus.className = `dot ${status}`;
  topStatus.title = text || status;
  if (status === 'reconnecting') topbar.classList.add('warn'); else topbar.classList.remove('warn');
}

settings.on('change', () => { if (settings.v.tfBar.join() !== renderedTfKey) renderTfs(); });
let renderedTfKey = '';
session.on('trader', renderTop);
session.on('pnl', renderTop);
session.on('positions', () => { renderTop(); drawTradeLines(); });
session.on('status', renderStatus);

// ---- open trades on the chart -------------------------------------------------------------

function drawTradeLines() {
  const sym = chart.sym;
  if (!sym) { chart.setTradeLines([]); return; }
  const s = session;
  const lines = [];
  const lots = (v) => s.volumeToLots(sym, v).toFixed(2);
  for (const p of s.positions.values()) {
    if (p.tradeData.symbolId !== sym.id) continue;
    const buy = p.tradeData.tradeSide === TradeSide.BUY;
    const pnl = s.pnl.get(p.positionId)?.net;
    lines.push({ id: `p${p.positionId}`, kind: 'position', ref: p, price: Number(p.price), color: buy ? '#2F80ED' : '#EB5757', title: `${buy ? 'BUY' : 'SELL'} ${lots(p.tradeData.volume)}${pnl != null ? ` ${fmtSigned(pnl, 2)}` : ''}` });
    if (p.stopLoss) lines.push({ id: `ps${p.positionId}`, kind: 'position', ref: p, price: Number(p.stopLoss), color: COLORS.sl, title: 'SL', dashed: true });
    if (p.takeProfit) lines.push({ id: `pt${p.positionId}`, kind: 'position', ref: p, price: Number(p.takeProfit), color: COLORS.tp, title: 'TP', dashed: true });
  }
  for (const o of s.orders.values()) {
    if (o.tradeData.symbolId !== sym.id) continue;
    lines.push({ id: `o${o.orderId}`, kind: 'order', ref: o, price: orderPrice(o), color: '#BB86FC', title: `${orderTypeName(o)} ${lots(o.tradeData.volume)}`, dashed: true });
  }
  chart.setTradeLines(lines);
}
session.on('pnl', drawTradeLines);

chart.on('tradeLineTap', (l) => {
  if (l.kind === 'position') { show('trades'); trades.tab = 'positions'; trades.modifyPosition(l.ref); }
  else { show('trades'); trades.tab = 'orders'; trades.modifyOrder(l.ref); }
});

// ---- connecting -------------------------------------------------------------------------------

async function startSession(mode, auth) {
  await session.start(mode, auth);
  store.set(MODE_KEY, mode);
}

session.on('ready', () => {
  connectEl.classList.remove('open');
  renderTop();
  renderStatus();
  strength.start();
  watch.render();
  more.render();
  const sym = session.symbolByName(settings.v.lastSymbol) || session.findPair('EURUSD') || [...session.symbols.values()][0];
  openChart(sym);
  bridge.keepScreenOn(settings.v.keepScreenOn);
});

session.on('needLogin', (e) => {
  toast(e.message, 'error', 6000);
  showConnect();
});

session.on('execution', (e) => {
  // stop loss / take profit hits and other server-side closes
  if (e.isServerEvent && e.deal?.closePositionDetail) {
    const sym = session.symbols.get(e.deal.symbolId);
    const c = e.deal.closePositionDetail;
    const net = (Number(c.grossProfit) + Number(c.swap) + Number(c.commission)) / 10 ** (c.moneyDigits ?? 2);
    toast(`${sym?.name || ''} closed by the server: ${fmtSigned(net, 2)} ${session.trader?.depositCcy || ''}`, net >= 0 ? 'ok' : 'error', 5000);
    bridge.vibrate(60);
  }
});

function showConnect() {
  connectEl.classList.add('open');
}

async function logout() {
  strength.stop();
  session.stop();
  store.remove(MODE_KEY);
  const auth = loadAuth();
  saveAuth({ clientId: auth.clientId, clientSecret: auth.clientSecret, redirectUri: auth.redirectUri });
  showConnect();
}

// ---- phone integration ------------------------------------------------------------------------

native.onBack = () => {
  if (popBack()) return true;
  if (connectEl.classList.contains('open')) return false;
  if (app.screen !== 'chart') { show('chart'); return true; }
  return false;
};

let pausedAt = 0;
native.onPause = () => { pausedAt = Date.now(); };
native.onResume = () => {
  if (pausedAt && Date.now() - pausedAt > 15000) session.checkHealth();
  pausedAt = 0;
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) native.onPause(); else native.onResume();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') popBack(); });

// ---- start ------------------------------------------------------------------------------------

renderTfs();
show('chart');
renderStatus();
(async () => {
  const mode = store.get(MODE_KEY, null);
  const oandaToken = store.get(OANDA_KEY, '');
  const auth = mode === 'live' ? { oandaToken } : loadAuth();
  if (mode === 'practice' || (mode === 'live' && oandaToken) || (mode === 'api' && auth.accessToken)) {
    try {
      await session.start(mode, auth);
      return;
    } catch (e) {
      toast(e.message, 'error', 6000);
    }
  }
  showConnect();
})();
