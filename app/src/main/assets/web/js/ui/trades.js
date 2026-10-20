// Trades screen: account summary, open positions (modify SL / TP, close all or part),
// pending orders (modify, cancel) and the last week's closed trades.

import { h, clear, dialog, toast, confirmBox, numberInput, segmented } from './dom.js';
import { fmt, fmtMoney, fmtSigned, parseNum, roundTo } from '../core/util.js';
import { TradeSide, OrderType } from '../ctrader/protocol.js';

const sideName = (s) => (s === TradeSide.BUY ? 'BUY' : 'SELL');

export function orderTypeName(o) {
  const side = o.tradeData.tradeSide === TradeSide.BUY ? 'Buy' : 'Sell';
  if (o.orderType === OrderType.LIMIT) return `${side} Limit`;
  if (o.orderType === OrderType.STOP) return `${side} Stop`;
  if (o.orderType === OrderType.STOP_LIMIT) return `${side} Stop Limit`;
  return side;
}

export const orderPrice = (o) => o.limitPrice ?? o.stopPrice ?? 0;

export class TradesView {
  constructor(root, { session, openChart }) {
    this.session = session;
    this.openChart = openChart;
    this.root = root;
    this.tab = 'positions';
    this.history = null;
    this.build();
    const later = () => this.scheduleRender();
    session.on('positions', later);
    session.on('pnl', later);
    session.on('trader', later);
    session.on('ready', () => { this.history = null; later(); });
  }

  build() {
    this.summary = h('div', { class: 'card summary' });
    this.tabs = segmented([
      { label: 'Positions', value: 'positions' }, { label: 'Orders', value: 'orders' }, { label: 'History', value: 'history' },
    ], this.tab, (t) => { this.tab = t; this.render(); });
    this.list = h('div', { class: 'list' });
    this.root.append(h('div', { class: 'screen-pad' }, this.summary, this.tabs, this.list));
  }

  scheduleRender() {
    if (this.renderTimer) return;
    this.renderTimer = setTimeout(() => { this.renderTimer = null; this.render(); }, 300);
  }

  visible() { return this.root.classList.contains('active'); }

  render() {
    this.renderSummary();
    if (!this.visible()) return;
    if (this.tab === 'positions') this.renderPositions();
    else if (this.tab === 'orders') this.renderOrders();
    else this.renderHistory();
  }

  renderSummary() {
    const a = this.session.accountSummary();
    if (!a) { clear(this.summary, h('div', { class: 'muted' }, 'Not connected')); return; }
    const cell = (k, v, cls = '') => h('div', { class: 'sum-cell' }, h('small', {}, k), h('b', { class: cls }, v));
    clear(this.summary,
      cell('Balance', `${fmtMoney(a.balance)} ${a.ccy}`),
      cell('Equity', fmtMoney(a.equity)),
      cell('Floating', fmtSigned(a.floating, 2), a.floating > 0 ? 'pos' : a.floating < 0 ? 'neg' : ''),
      cell('Margin', fmtMoney(a.margin)),
      cell('Free', fmtMoney(a.free)),
      cell('Level', a.level ? `${fmt(a.level, 0)}%` : '--'));
  }

  sym(id) { return this.session.symbols.get(id); }

  renderPositions() {
    const s = this.session;
    const rows = [...s.positions.values()].sort((a, b) => (b.tradeData.openTimestamp || 0) - (a.tradeData.openTimestamp || 0));
    if (!rows.length) { clear(this.list, h('div', { class: 'empty' }, 'No open positions')); return; }
    clear(this.list, rows.map((p) => {
      const sym = this.sym(p.tradeData.symbolId);
      const d = s.digits(sym);
      const q = s.quote(p.tradeData.symbolId);
      const buy = p.tradeData.tradeSide === TradeSide.BUY;
      const now = q ? (buy ? q.bid : q.ask) : null;
      const pnl = s.pnl.get(p.positionId)?.net;
      const lots = sym ? s.volumeToLots(sym, p.tradeData.volume) : 0;
      return h('div', { class: 'row trade' },
        h('div', { class: 'row-main' },
          h('div', {}, h('b', {}, sym?.name || p.tradeData.symbolId), ' ', h('span', { class: buy ? 'pos' : 'neg' }, `${sideName(p.tradeData.tradeSide)} ${fmt(lots, 2)}`)),
          h('b', { class: pnl > 0 ? 'pos' : pnl < 0 ? 'neg' : '' }, pnl != null ? `${fmtSigned(pnl, 2)} ${s.trader?.depositCcy || ''}` : '…')),
        h('div', { class: 'row-sub' },
          `${Number(p.price).toFixed(d)} → ${now ? now.toFixed(d) : '--'}`,
          h('span', {}, `SL ${p.stopLoss ? Number(p.stopLoss).toFixed(d) : '-'} · TP ${p.takeProfit ? Number(p.takeProfit).toFixed(d) : '-'}`)),
        p.tradeData.comment ? h('div', { class: 'row-sub muted' }, p.tradeData.comment) : null,
        h('div', { class: 'row-actions' },
          h('button', { class: 'chip', onclick: () => sym && this.openChart(sym) }, 'Chart'),
          h('button', { class: 'chip', onclick: () => this.modifyPosition(p) }, 'Modify'),
          h('button', { class: 'chip danger', onclick: () => this.closePosition(p) }, 'Close')));
    }));
  }

  renderOrders() {
    const s = this.session;
    const rows = [...s.orders.values()];
    if (!rows.length) { clear(this.list, h('div', { class: 'empty' }, 'No pending orders')); return; }
    clear(this.list, rows.map((o) => {
      const sym = this.sym(o.tradeData.symbolId);
      const d = s.digits(sym);
      const lots = sym ? s.volumeToLots(sym, o.tradeData.volume) : 0;
      const buy = o.tradeData.tradeSide === TradeSide.BUY;
      return h('div', { class: 'row trade' },
        h('div', { class: 'row-main' },
          h('div', {}, h('b', {}, sym?.name || ''), ' ', h('span', { class: buy ? 'pos' : 'neg' }, `${orderTypeName(o)} ${fmt(lots, 2)}`)),
          h('b', {}, `@ ${orderPrice(o).toFixed(d)}`)),
        h('div', { class: 'row-sub' }, `SL ${o.stopLoss ? Number(o.stopLoss).toFixed(d) : '-'} · TP ${o.takeProfit ? Number(o.takeProfit).toFixed(d) : '-'}`),
        h('div', { class: 'row-actions' },
          h('button', { class: 'chip', onclick: () => sym && this.openChart(sym) }, 'Chart'),
          h('button', { class: 'chip', onclick: () => this.modifyOrder(o) }, 'Modify'),
          h('button', { class: 'chip danger', onclick: () => this.cancelOrder(o) }, 'Cancel')));
    }));
  }

  async renderHistory() {
    const s = this.session;
    if (!this.history) {
      clear(this.list, h('div', { class: 'empty' }, 'Loading the last 7 days…'));
      try {
        const deals = await s.deals(s.now() - 7 * 86400000, s.now());
        this.history = deals.filter((d) => d.closePositionDetail).sort((a, b) => b.executionTimestamp - a.executionTimestamp);
      } catch (e) {
        clear(this.list, h('div', { class: 'empty' }, `Couldn't load history: ${e.message}`));
        return;
      }
      if (this.tab !== 'history') return;
    }
    const refresh = h('button', { class: 'chip', onclick: () => { this.history = null; this.renderHistory(); } }, 'Refresh');
    if (!this.history.length) { clear(this.list, h('div', { class: 'empty' }, 'No closed trades in the last 7 days'), refresh); return; }
    let total = 0;
    const rows = this.history.map((dl) => {
      const c = dl.closePositionDetail;
      const md = c.moneyDigits ?? 2;
      const net = (Number(c.grossProfit) + Number(c.swap) + Number(c.commission) - Number(c.pnlConversionFee || 0)) / 10 ** md;
      total += net;
      const sym = this.sym(dl.symbolId);
      const d = s.digits(sym);
      const lots = sym ? s.volumeToLots(sym, c.closedVolume ?? dl.filledVolume) : 0;
      // the closing deal's side is the opposite of the position's
      const posSide = dl.tradeSide === TradeSide.BUY ? 'SELL' : 'BUY';
      return h('div', { class: 'row trade' },
        h('div', { class: 'row-main' },
          h('div', {}, h('b', {}, sym?.name || dl.symbolId), ' ', h('span', { class: posSide === 'BUY' ? 'pos' : 'neg' }, `${posSide} ${fmt(lots, 2)}`)),
          h('b', { class: net > 0 ? 'pos' : net < 0 ? 'neg' : '' }, fmtSigned(net, 2))),
        h('div', { class: 'row-sub' },
          `${Number(c.entryPrice).toFixed(d)} → ${Number(dl.executionPrice).toFixed(d)}`,
          h('span', { class: 'muted' }, new Date(dl.executionTimestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))));
    });
    clear(this.list,
      h('div', { class: 'row total' }, h('span', {}, `${this.history.length} closed trades, 7 days`), h('b', { class: total >= 0 ? 'pos' : 'neg' }, `${fmtSigned(total, 2)} ${s.trader?.depositCcy || ''}`)),
      rows, refresh);
  }

  // ---- actions ------------------------------------------------------------------------------

  async modifyPosition(p) {
    const s = this.session;
    const sym = this.sym(p.tradeData.symbolId);
    const d = s.digits(sym);
    const slIn = numberInput({ value: p.stopLoss ? Number(p.stopLoss).toFixed(d) : '', placeholder: 'none' });
    const tpIn = numberInput({ value: p.takeProfit ? Number(p.takeProfit).toFixed(d) : '', placeholder: 'none' });
    const body = h('div', { class: 'form' },
      h('p', {}, `${sym?.name} ${sideName(p.tradeData.tradeSide)} opened at ${Number(p.price).toFixed(d)}`),
      h('label', { class: 'field' }, h('span', {}, 'Stop loss'), slIn),
      h('label', { class: 'field' }, h('span', {}, 'Take profit'), tpIn),
      h('div', { class: 'chips' },
        h('button', { class: 'chip', onclick: () => { slIn.value = Number(p.price).toFixed(d); } }, 'SL to entry (break-even)'),
        h('button', { class: 'chip', onclick: () => { slIn.value = ''; } }, 'No SL'),
        h('button', { class: 'chip', onclick: () => { tpIn.value = ''; } }, 'No TP')),
      h('p', { class: 'muted small' }, 'Leave a box empty for no stop loss / take profit.'));
    const ok = await dialog({ title: 'Modify position', body, actions: [{ label: 'Cancel', value: false }, { label: 'Save', value: true, kind: 'primary' }], dismissValue: false });
    if (!ok) return;
    const sl = parseNum(slIn.value), tp = parseNum(tpIn.value);
    try {
      await s.amendPosition(p.positionId, sl > 0 ? roundTo(sl, d) : 0, tp > 0 ? roundTo(tp, d) : 0);
      toast('Position updated', 'ok');
    } catch (e) {
      toast(e.message, 'error', 5000);
    }
  }

  async closePosition(p) {
    const s = this.session;
    const sym = this.sym(p.tradeData.symbolId);
    if (!sym) return;
    await s.details([sym.id]);
    const lim = s.lotLimits(sym);
    const full = s.volumeToLots(sym, p.tradeData.volume);
    const lotIn = numberInput({ value: String(roundTo(full, 8)) });
    const pnl = s.pnl.get(p.positionId)?.net;
    const body = h('div', { class: 'form' },
      h('p', {}, `${sym.name} ${sideName(p.tradeData.tradeSide)} ${fmt(full, 2)} lots${pnl != null ? `, now ${fmtSigned(pnl, 2)} ${s.trader?.depositCcy}` : ''}`),
      h('label', { class: 'field' }, h('span', {}, 'Lots to close'), lotIn),
      h('div', { class: 'chips' },
        h('button', { class: 'chip', onclick: () => { lotIn.value = String(roundTo(Math.floor(full / 2 / lim.step) * lim.step, 8)); } }, 'Half'),
        h('button', { class: 'chip', onclick: () => { lotIn.value = String(roundTo(full, 8)); } }, 'All')));
    const ok = await dialog({ title: 'Close position', body, actions: [{ label: 'Cancel', value: false }, { label: 'Close', value: true, kind: 'danger' }], dismissValue: false });
    if (!ok) return;
    const lots = Math.min(full, parseNum(lotIn.value));
    if (!(lots > 0)) { toast('Type the lots to close', 'error'); return; }
    const volume = Math.round(Math.round(lots / lim.step) * lim.step * (sym.details.lotSize ?? 10000000));
    try {
      await s.closePosition(p.positionId, Math.min(volume, p.tradeData.volume));
      toast(`Closing ${fmt(lots, 2)} ${sym.name}`, 'ok');
    } catch (e) {
      toast(e.message, 'error', 5000);
    }
  }

  async modifyOrder(o) {
    const s = this.session;
    const sym = this.sym(o.tradeData.symbolId);
    const d = s.digits(sym);
    const pxIn = numberInput({ value: orderPrice(o).toFixed(d) });
    const slIn = numberInput({ value: o.stopLoss ? Number(o.stopLoss).toFixed(d) : '', placeholder: 'none' });
    const tpIn = numberInput({ value: o.takeProfit ? Number(o.takeProfit).toFixed(d) : '', placeholder: 'none' });
    const body = h('div', { class: 'form' },
      h('p', {}, `${sym?.name} ${orderTypeName(o)}`),
      h('label', { class: 'field' }, h('span', {}, 'Entry price'), pxIn),
      h('label', { class: 'field' }, h('span', {}, 'Stop loss'), slIn),
      h('label', { class: 'field' }, h('span', {}, 'Take profit'), tpIn));
    const ok = await dialog({ title: 'Modify order', body, actions: [{ label: 'Cancel', value: false }, { label: 'Save', value: true, kind: 'primary' }], dismissValue: false });
    if (!ok) return;
    const px = parseNum(pxIn.value), sl = parseNum(slIn.value), tp = parseNum(tpIn.value);
    const fields = {};
    if (px > 0) fields[o.orderType === OrderType.LIMIT ? 'limitPrice' : 'stopPrice'] = roundTo(px, d);
    if (sl > 0) fields.stopLoss = roundTo(sl, d);
    if (tp > 0) fields.takeProfit = roundTo(tp, d);
    try {
      await s.amendOrder(o.orderId, fields);
      toast('Order updated', 'ok');
    } catch (e) {
      toast(e.message, 'error', 5000);
    }
  }

  async cancelOrder(o) {
    const sym = this.sym(o.tradeData.symbolId);
    if (!(await confirmBox('Cancel order', `Cancel ${sym?.name} ${orderTypeName(o)} @ ${orderPrice(o).toFixed(this.session.digits(sym))}?`, 'Cancel order', 'danger'))) return;
    try {
      await this.session.cancelOrder(o.orderId);
      toast('Order cancelled', 'ok');
    } catch (e) {
      toast(e.message, 'error', 5000);
    }
  }
}
