// QuickLot order card: the phone version of the user's QuickLot Panel (compact Position Sizer).
// Risk % and stop loss in, lots out; BUY / SELL place the lines for that direction first
// (mirroring a level that is on the wrong side), then ask before sending, like the MT5 panel.

import { h, setText, clear, numberInput, segmented, dialog, toast, confirmBox, icon } from './dom.js';
import { fmt, fmtMoney, parseNum, roundTo } from '../core/util.js';
import { riskMoney, lotsForRisk, riskForLots, commissionPerLot, pendingKind, placeLevels } from '../trade/sizer.js';
import { marketStatus } from '../trade/schedule.js';
import { ExecutionType } from '../ctrader/protocol.js';
import { bridge } from './bridge.js';

const KIND_LABEL = { limit: 'Limit', stop: 'Stop' };

export class QuickLotCard {
  constructor(root, { session, settings, chart }) {
    this.session = session;
    this.settings = settings;
    this.chart = chart;
    this.root = root;
    this.st = { side: 'buy', type: 'market', entry: null, sl: null, tp: null, tpOn: settings.v.autoTp, comment: '', showLines: true, expanded: false };
    this.symId = null;
    this.busy = false;
    this.build();
    chart.on('loaded', () => this.onSymbol());
    chart.on('quote', () => this.refresh());
    chart.on('lineDrag', ({ kind, price }) => this.onDrag(kind, price));
    session.on('trader', () => this.refresh());
  }

  get sym() { return this.chart.sym; }
  get digits() { return this.session.digits(this.sym); }
  get pip() { return this.session.pipSize(this.sym); }

  // ---- layout -----------------------------------------------------------------------------

  build() {
    const v = this.settings.v;
    this.sellBtn = h('button', { class: 'ql-btn sell', onclick: () => this.trade('sell') }, h('span', {}, 'SELL'), this.sellPx = h('b', {}, '--'));
    this.buyBtn = h('button', { class: 'ql-btn buy', onclick: () => this.trade('buy') }, h('span', {}, 'BUY'), this.buyPx = h('b', {}, '--'));
    this.lotsEl = h('div', { class: 'ql-lots' }, '--');
    this.spreadEl = h('div', { class: 'ql-spread' }, '');
    this.sumEl = h('div', { class: 'ql-sum-text' }, '');
    this.chev = h('span', { class: 'ql-chev' }, icon('up', 18));

    this.typeSeg = segmented([{ label: 'Market', value: 'market' }, { label: 'Pending', value: 'pending' }], this.st.type, (t) => this.setType(t));
    this.entryIn = numberInput({ onChange: (t) => this.onEntryTyped(t) });
    this.entryKind = h('span', { class: 'ql-note' }, '');
    this.entryRow = h('div', { class: 'ql-row' }, h('label', {}, 'Entry'), this.entryIn, this.entryKind);
    this.riskIn = numberInput({ value: String(v.riskPct), onChange: (t) => this.onRiskTyped(t) });
    this.riskMoneyEl = h('span', { class: 'ql-note' }, '');
    this.slIn = numberInput({ onChange: (t) => this.onDistTyped('sl', t) });
    this.slPx = h('span', { class: 'ql-note' }, '');
    this.tpChk = h('input', { type: 'checkbox' });
    this.tpChk.checked = this.st.tpOn;
    this.tpChk.addEventListener('change', () => this.setTpOn(this.tpChk.checked));
    this.tpIn = numberInput({ onChange: (t) => this.onDistTyped('tp', t) });
    this.tpPx = h('span', { class: 'ql-note' }, '');
    this.commEl = h('span', { class: 'ql-note' }, '');
    this.commIn = numberInput({ placeholder: 'per lot', onChange: (t) => this.onCommTyped(t), cls: 'small' });
    this.commentIn = h('input', { class: 'text', type: 'text', placeholder: 'comment (optional)', maxlength: '60' });
    this.commentIn.addEventListener('input', () => { this.st.comment = this.commentIn.value; });
    this.linesBtn = h('button', { class: 'chip', 'aria-label': 'Show or hide the lines', onclick: () => this.toggleLines() });
    this.renderLinesBtn();
    this.askBtn = h('button', { class: 'chip', onclick: () => this.toggleAsk() }, '');
    this.renderAskBtn();

    // compact on purpose: the chart must keep most of a phone screen while this is open
    const cell = (label, input, sub) => h('div', { class: 'ql-cell' }, h('div', { class: 'ql-cell-label' }, label), input, sub);
    this.more = h('div', { class: 'ql-more' },
      h('div', { class: 'ql-row wrap' }, this.typeSlot = h('span', {}, this.typeSeg),
        h('span', { class: 'ql-tools' }, this.linesBtn,
          h('button', { class: 'chip', 'aria-label': 'Reset lines', onclick: () => this.resetLevels(true) }, icon('reset', 14)),
          this.askBtn)),
      this.entryRow,
      h('div', { class: 'ql-grid' },
        cell('Risk %', this.riskIn, this.riskMoneyEl),
        cell(h('span', { class: 'sl' }, 'SL pips'), this.slIn, this.slPx),
        cell(h('label', { class: 'tp' }, this.tpChk, 'TP pips'), this.tpIn, this.tpPx)),
      h('div', { class: 'ql-row' }, h('label', {}, 'Comm.'), this.commIn, this.commEl),
      h('div', { class: 'ql-row' }, this.commentIn));

    this.card = h('div', { class: 'ql' },
      h('div', { class: 'ql-top' }, this.sellBtn, h('div', { class: 'ql-mid' }, this.lotsEl, this.spreadEl), this.buyBtn),
      h('div', { class: 'ql-sum', onclick: () => this.toggleExpanded() }, this.sumEl, this.chev),
      this.more);
    this.root.append(this.card);
    this.setExpanded(false);
  }

  toggleExpanded() { this.setExpanded(!this.st.expanded); }

  setExpanded(on) {
    this.st.expanded = on;
    this.more.style.display = on ? '' : 'none';
    clear(this.chev, icon(on ? 'down' : 'up', 18));
    // the chart is sized by its container; tell it the space changed
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }

  renderLinesBtn() {
    clear(this.linesBtn, icon(this.st.showLines ? 'eye' : 'eyeOff', 14), ' Lines');
  }

  renderAskBtn() {
    const on = this.settings.v.askBeforeSending;
    clear(this.askBtn, on ? 'Ask ✓' : 'Instant ⚡');
    this.askBtn.classList.toggle('warn', !on);
  }

  toggleAsk() {
    this.settings.update((v) => { v.askBeforeSending = !v.askBeforeSending; });
    this.renderAskBtn();
    toast(this.settings.v.askBeforeSending ? 'Orders will ask before sending' : 'Instant: BUY / SELL send right away', this.settings.v.askBeforeSending ? '' : 'warn');
  }

  toggleLines() {
    this.st.showLines = !this.st.showLines;
    this.renderLinesBtn();
    toast(this.st.showLines ? 'Lines shown' : 'Lines hidden - BUY / SELL still work');
    this.refresh();
  }

  // ---- state changes ------------------------------------------------------------------------

  onSymbol() {
    if (this.symId !== this.sym?.id) {
      this.symId = this.sym?.id;
      this.st.entry = this.st.sl = this.st.tp = null;
      this.st.type = 'market';
      this.typeSeg = segmented([{ label: 'Market', value: 'market' }, { label: 'Pending', value: 'pending' }], 'market', (t) => this.setType(t));
      clear(this.typeSlot, this.typeSeg);
    }
    this.refresh();
  }

  marketPrice(side) {
    const q = this.session.quote(this.sym?.id);
    if (!q) return null;
    return side === 'buy' ? q.ask : q.bid;
  }

  currentEntry() {
    return this.st.type === 'market' ? this.marketPrice(this.st.side) : this.st.entry;
  }

  /** Default lines: SL 1.5 x ATR(14) of the chart away, TP = SL distance x TP multiplier. */
  resetLevels(force) {
    const entryM = this.marketPrice(this.st.side);
    if (!(entryM > 0)) return;
    if (!force && this.st.sl != null) return;
    const d = this.digits;
    const dist = Math.max(this.chart.atr() * this.settings.v.slAtrMultiple, 5 * this.pip);
    const s = this.st.side === 'buy' ? 1 : -1;
    if (this.st.type === 'pending') this.st.entry = roundTo(entryM - s * dist * 0.5, d);
    const entry = this.currentEntry();
    this.st.sl = roundTo(entry - s * dist, d);
    this.st.tp = roundTo(entry + s * dist * this.settings.v.tpMultiplier, d);
    this.refresh();
  }

  /** Market <-> pending moves entry, SL and TP together, so the pip distances stay the same. */
  setType(t) {
    const m = this.marketPrice(this.st.side);
    const before = this.currentEntry();
    this.st.type = t;
    if (!(m > 0) || !(before > 0)) { this.refresh(); return; }
    let target = m;
    if (t === 'pending') {
      const dist = Math.abs(before - (this.st.sl ?? before)) || 10 * this.pip;
      const s = this.st.side === 'buy' ? 1 : -1;
      target = roundTo(m - s * dist * 0.5, this.digits); // a limit order half a stop away
      this.st.entry = target;
    }
    const shift = target - before;
    if (this.st.sl != null) this.st.sl = roundTo(this.st.sl + shift, this.digits);
    if (this.st.tp != null) this.st.tp = roundTo(this.st.tp + shift, this.digits);
    this.refresh();
  }

  setTpOn(on) {
    this.st.tpOn = on;
    if (on && this.st.tp == null) {
      const e = this.currentEntry();
      const s = this.st.side === 'buy' ? 1 : -1;
      if (e > 0 && this.st.sl != null) this.st.tp = roundTo(e + s * Math.abs(e - this.st.sl) * this.settings.v.tpMultiplier, this.digits);
    }
    this.refresh();
  }

  onDrag(kind, price) {
    if (kind === 'entry') this.st.entry = price;
    else this.st[kind] = price;
    // a dragged SL decides the direction, as in Position Sizer (SL below entry = buy)
    if (kind === 'sl') {
      const e = this.currentEntry();
      if (e > 0 && this.st.type === 'pending') this.st.side = price < e ? 'buy' : 'sell';
    }
    this.refresh();
  }

  onEntryTyped(t) {
    const v = parseNum(t);
    if (v > 0) this.st.entry = roundTo(v, this.digits);
    this.refresh();
  }

  onRiskTyped(t) {
    const v = parseNum(t);
    if (v > 0 && v <= 100) this.settings.update((s) => { s.riskPct = v; });
    this.riskIn.value = String(this.settings.v.riskPct);
    this.refresh();
  }

  onDistTyped(kind, t) {
    const pips = parseNum(t);
    const e = this.currentEntry();
    if (!(pips > 0) || !(e > 0)) { this.refresh(); return; }
    const s = this.st.side === 'buy' ? 1 : -1;
    const dist = pips * this.pip;
    if (kind === 'sl') this.st.sl = roundTo(e - s * dist, this.digits);
    else this.st.tp = roundTo(e + s * dist, this.digits);
    this.refresh();
  }

  onCommTyped(t) {
    const v = parseNum(t);
    const name = this.sym?.plain;
    if (!name) return;
    this.settings.update((s) => {
      if (v > 0) s.commission[name] = v; else delete s.commission[name];
    });
    this.refresh();
  }

  // ---- the numbers --------------------------------------------------------------------------

  calc() {
    const s = this.session, sym = this.sym;
    const tr = s.trader;
    const q = s.quote(sym?.id);
    if (!sym?.details || !tr || !q || !(q.bid > 0)) return null;
    const d = sym.details;
    const entry = this.currentEntry();
    const sl = this.st.sl, tp = this.st.tpOn ? this.st.tp : null;
    const lotUnits = s.lotUnits(sym);
    const dep = tr.depositAssetId;
    const usdId = s.assetIdByName('USD');
    const quoteToDep = s.rate(sym.quoteAssetId, dep);
    let unitValue = null;
    if (sym.baseAssetId === dep && sl > 0) unitValue = lotUnits / sl; // P&L converted back at the stop price
    else if (quoteToDep != null) unitValue = lotUnits * quoteToDep;
    const typed = Number(this.settings.v.commission[sym.plain]) || 0;
    const broker = commissionPerLot(d, lotUnits, {
      usdToDeposit: usdId ? s.rate(usdId, dep) : null, quoteToDeposit: quoteToDep,
      baseToUsd: usdId ? s.rate(sym.baseAssetId, usdId) : null, price: entry,
    });
    const hasRule = Number(d.preciseTradingCommissionRate) > 0;
    const commission = hasRule ? broker : typed;
    const balance = tr.balanceValue;
    const money = riskMoney(balance, this.settings.v.riskPct, tr.depositDigits ?? 2);
    const slDist = entry > 0 && sl > 0 ? Math.abs(entry - sl) : 0;
    const tpDist = entry > 0 && tp > 0 ? Math.abs(tp - entry) : 0;
    const lim = s.lotLimits(sym);
    const sized = unitValue != null && commission != null
      ? lotsForRisk({ riskMoney: money, slDistance: slDist, unitValue, commissionPerLot: commission, minLots: lim.min, maxLots: lim.max, stepLots: lim.step })
      : { lots: 0, adjusted: null };
    const risk = unitValue != null && commission != null ? riskForLots({ lots: sized.lots, slDistance: slDist, unitValue, commissionPerLot: commission }) : null;
    return {
      sym, q, entry, sl, tp, slDist, tpDist, lotUnits, unitValue, commission, commissionSource: hasRule ? 'broker' : typed > 0 ? 'typed' : 'none',
      money, balance, lots: sized.lots, adjusted: sized.adjusted, risk, riskPct: risk != null && balance > 0 ? (risk / balance) * 100 : null,
      rr: slDist > 0 && tpDist > 0 ? tpDist / slDist : null, spread: (q.ask - q.bid) / this.pip, ccy: tr.depositCcy, lim,
    };
  }

  refresh() {
    if (!this.sym) return;
    if (this.st.sl == null) this.resetLevels(false);
    const c = this.calc();
    const d = this.digits;
    const pip = this.pip;
    const pipFmt = (x) => fmt(x / pip, 1);
    const q = c?.q || this.session.quote(this.sym.id);
    setText(this.sellPx, q?.bid > 0 ? q.bid.toFixed(d) : '--');
    setText(this.buyPx, q?.ask > 0 ? q.ask.toFixed(d) : '--');
    setText(this.spreadEl, q?.bid > 0 ? fmt((q.ask - q.bid) / pip, 1) : '');
    if (!c) {
      setText(this.lotsEl, '--');
      setText(this.sumEl, this.session.ready ? 'waiting for prices…' : 'not connected');
      this.chart.setOrderLines(null);
      return;
    }
    const lotDigits = Math.max(0, Math.round(-Math.log10(c.lim.step || 0.01)));
    setText(this.lotsEl, c.lots > 0 ? c.lots.toFixed(lotDigits) : '--');
    this.lotsEl.classList.toggle('warn', c.adjusted === 'min');

    const riskTxt = c.risk != null ? `${fmt(c.riskPct, 2)}% = ${fmtMoney(c.risk)} ${c.ccy}` : 'risk …';
    setText(this.sumEl, `${riskTxt} · SL ${c.slDist ? pipFmt(c.slDist) : '--'} · TP ${c.tpDist ? pipFmt(c.tpDist) : '--'}${c.rr ? ` · RR ${fmt(c.rr, 2)}` : ''}`);
    this.sumEl.classList.toggle('warn', c.adjusted === 'min');

    // expanded rows
    const pending = this.st.type === 'pending';
    this.entryRow.style.display = pending ? '' : 'none';
    if (pending && document.activeElement !== this.entryIn) this.entryIn.value = c.entry > 0 ? c.entry.toFixed(d) : '';
    if (pending && c.entry > 0) {
      const kind = pendingKind(this.st.side, c.entry, c.q.bid, c.q.ask);
      setText(this.entryKind, `${this.st.side === 'buy' ? 'Buy' : 'Sell'} ${KIND_LABEL[kind]}`);
    }
    // with the minimum lot the real risk (in the summary line) is above the target: amber
    setText(this.riskMoneyEl, `${fmtMoney(c.money)} ${c.ccy}`);
    this.riskMoneyEl.classList.toggle('warn', c.adjusted === 'min');
    if (document.activeElement !== this.slIn) this.slIn.value = c.slDist ? pipFmt(c.slDist) : '';
    setText(this.slPx, c.sl > 0 ? c.sl.toFixed(d) : '');
    this.tpIn.disabled = !this.st.tpOn;
    if (document.activeElement !== this.tpIn) this.tpIn.value = this.st.tpOn && c.tpDist ? pipFmt(c.tpDist) : '';
    setText(this.tpPx, this.st.tpOn && c.tp > 0 ? c.tp.toFixed(d) : '');
    if (c.commissionSource === 'broker') {
      this.commIn.style.display = 'none';
      setText(this.commEl, c.commission != null ? `${fmtMoney(c.commission)} ${c.ccy} per lot · from broker` : '… from broker');
      this.commEl.className = 'ql-note pos';
    } else {
      this.commIn.style.display = '';
      if (document.activeElement !== this.commIn) this.commIn.value = c.commissionSource === 'typed' ? String(c.commission) : '';
      setText(this.commEl, c.commissionSource === 'typed' ? `${c.ccy} per lot, one way` : 'not sent - type it');
      this.commEl.className = `ql-note ${c.commissionSource === 'typed' ? '' : 'warn'}`;
    }

    const label = (x) => (x ? `${pipFmt(x)} pips` : '');
    this.chart.setOrderLines({
      visible: this.st.showLines, entry: c.entry, entryShown: pending, sl: c.sl, tp: c.tp,
      labels: { entry: pending ? `${this.st.side.toUpperCase()} ${this.entryKind.textContent.split(' ')[1] || ''}`.trim() : '', sl: `SL ${label(c.slDist)}`, tp: `TP ${label(c.tpDist)}` },
    });
  }

  // ---- sending ------------------------------------------------------------------------------

  async trade(side) {
    if (this.busy) return;
    const s = this.session;
    if (!s.ready) { toast('Not connected to cTrader', 'error'); return; }
    const sym = this.sym;
    if (!sym?.details) return;
    const d = this.digits;

    // QuickLot: put the lines on the right side for this direction first
    const entryNow = this.st.type === 'market' ? this.marketPrice(side) : this.st.entry;
    if (!(entryNow > 0)) { toast('No price yet', 'error'); return; }
    const placed = placeLevels(side, entryNow, this.st.sl, this.st.tpOn ? this.st.tp : null, d);
    this.st.side = side;
    this.st.sl = placed.sl;
    if (this.st.tpOn) this.st.tp = placed.tp;
    this.refresh();

    const c = this.calc();
    if (!c) { toast('Waiting for prices', 'error'); return; }
    if (!(c.sl > 0) || !(c.slDist > 0)) { toast('Set a stop loss first', 'error'); return; }
    if (c.unitValue == null || c.commission == null) { toast('Still loading the currency conversion - try again in a second', 'warn'); return; }
    if (!(c.lots > 0)) { toast('Position size is 0 - check risk % and stop loss', 'error'); return; }
    const kind = this.st.type === 'market' ? 'market' : pendingKind(side, c.entry, c.q.bid, c.q.ask);

    const status = marketStatus(sym.details, s.now() / 1000);
    if (!status.open) {
      const when = status.nextOpen ? new Date(status.nextOpen * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'later';
      const go = await confirmBox('Market closed', `${sym.name} is closed now (${status.reason}). Trading resumes ${when} (phone time). Send the order anyway?`, 'Send anyway', 'danger');
      if (!go) return;
    }

    const tfId = this.chart.tf.id;
    const comment = [this.settings.v.commentTimeframe ? tfId : '', this.st.comment.trim()].filter(Boolean).join(' ');
    const what = `${side.toUpperCase()} ${c.lots} ${sym.name}${kind === 'market' ? ' at market' : ` ${side === 'buy' ? 'Buy' : 'Sell'} ${KIND_LABEL[kind]} @ ${c.entry.toFixed(d)}`}`;
    if (this.settings.v.askBeforeSending) {
      const pipFmt = (x) => fmt(x / this.pip, 1);
      const rows = [
        ['Stop loss', `${c.sl.toFixed(d)}  (${pipFmt(c.slDist)} pips)`],
        ['Take profit', c.tp > 0 ? `${c.tp.toFixed(d)}  (${pipFmt(c.tpDist)} pips)` : 'none'],
        ['Risk', `${fmtMoney(c.risk)} ${c.ccy}  (${fmt(c.riskPct, 2)}%)${c.adjusted === 'min' ? '  - minimum lot' : ''}`],
        ['Commission', c.commission ? `2 × ${fmtMoney(c.commission * c.lots)} ${c.ccy}` : 'none'],
        ['Comment', comment || '-'],
      ];
      const body = h('div', { class: 'confirm' },
        h('div', { class: `confirm-what ${side}` }, what),
        h('table', {}, rows.map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, v)))),
        h('p', { class: 'muted small' }, s.mode === 'live' ? 'Live practice - real prices, simulated fill, no real order.'
          : s.practice ? 'Practice mode - simulated prices, no real order.' : `Demo account ${s.account?.traderLogin ?? ''}`));
      const ok = await dialog({ title: 'Send order?', body, actions: [{ label: 'Cancel', value: false }, { label: `Send ${side.toUpperCase()}`, value: true, kind: side }], dismissValue: false });
      if (!ok) return;
    }

    // recompute with the price of this moment: market orders take the stop as a distance
    const q = s.quote(sym.id);
    const px = side === 'buy' ? q.ask : q.bid;
    const slDistance = kind === 'market' ? roundTo(side === 'buy' ? px - c.sl : c.sl - px, d) : 0;
    const tpDistance = kind === 'market' && c.tp > 0 ? roundTo(side === 'buy' ? c.tp - px : px - c.tp, d) : 0;
    if (kind === 'market' && !(slDistance > 0)) { toast('The price moved past your stop loss - move the SL line', 'error'); return; }
    if (kind === 'market' && c.tp > 0 && !(tpDistance > 0)) { toast('The price moved past your take profit - move the TP line', 'error'); return; }
    const lim = c.lim;
    const volume = Math.round(Math.round(c.lots / lim.step) * lim.step * (sym.details.lotSize ?? 10000000));

    this.busy = true;
    this.card.classList.add('busy');
    try {
      const res = await s.placeOrder({
        symbolId: sym.id, side, type: kind, volume, price: c.entry, sl: c.sl, tp: c.tp > 0 ? c.tp : 0,
        slDistance, tpDistance, comment,
      });
      const orderId = res.payload?.order?.orderId;
      toast(`${what} - sent`, 'ok');
      bridge.vibrate(30);
      if (kind === 'market' && orderId) this.waitForFill(orderId, sym);
    } catch (e) {
      toast(e.message, 'error', 5000);
    } finally {
      this.busy = false;
      this.card.classList.remove('busy');
    }
  }

  waitForFill(orderId, sym) {
    const off = this.session.on('execution', (e) => {
      if (e.order?.orderId !== orderId) return;
      if (e.executionType === ExecutionType.ORDER_FILLED || e.executionType === ExecutionType.ORDER_PARTIAL_FILL) {
        const px = e.deal?.executionPrice ?? e.position?.price;
        toast(`Filled ${sym.name} @ ${Number(px).toFixed(this.session.digits(sym))}`, 'ok');
        off();
      } else if (e.executionType === ExecutionType.ORDER_REJECTED || e.executionType === ExecutionType.ORDER_CANCELLED) {
        toast(`Order ${e.errorCode ? `rejected: ${e.errorCode}` : 'cancelled'}`, 'error', 5000);
        off();
      }
    });
    setTimeout(off, 20000);
  }
}
