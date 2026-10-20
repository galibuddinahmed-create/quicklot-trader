// The chart: candles with the user's MT5 template "regular currency pair ltf" on it —
// Bollinger Bands (20, 2), EMA 200, DailyPivots (Fibonacci, bias block, round numbers),
// CandleCountdown, PairStrengthSpread and StochDivergence (5, 3, 3) in a lower pane —
// plus QuickLot's entry / SL / TP lines and the account's open trades.

import {
  createChart, CandlestickSeries, LineSeries, LineStyle, CrosshairMode, ColorType, createSeriesMarkers,
} from '../../vendor/lightweight-charts.mjs';
import { Emitter, fmtCountdown, roundTo, store, fmtSigned } from '../core/util.js';
import { TF, barEnd, displayOffset, DAY } from '../core/time.js';
import { applyTick, aggregateBars, mergeBars } from '../core/bars.js';
import { bollinger, movingAverage, atr } from '../ind/ta.js';
import { stochDivergence } from '../ind/stochdiv.js';
import { dailyPivots, PIVOT_NAMES } from '../ind/pivots.js';
import { rnClass, rnStep, averageDailyRange } from '../ind/roundnum.js';
import { pairStatus, strengthColor, CCY } from '../ind/strength.js';
import { SegmentsPrimitive, RoundLinesPrimitive, CountdownPrimitive } from './primitives.js';
import { h, setText, clear } from './dom.js';

// candles per timeframe (built ones are limited by how much base history one load should fetch)
const BAR_COUNT = {
  M1: 1500, M2: 1500, M3: 1500, M4: 1500, M5: 2000, M6: 1500, M10: 1500, M12: 1500, M15: 2000, M20: 1500, M30: 2000,
  H1: 2000, H2: 1500, H3: 1200, H4: 1000, H6: 600, H8: 500, H12: 400, D1: 300, W1: 300, MN1: 120,
};
const RN_STEP_KEY = 'ql.rnStep';

// colours from the template (MT5 stores them as BGR integers)
export const COLORS = {
  up: '#00CDD1', down: '#FF0000', bid: '#778899', ask: '#FF0000',
  stoMain: '#6495ED', stoSignal: '#FF0000', bullLine: '#FFD700', bearLine: '#FF0000', level: '#C0C0C0',
  pp: '#FFD700', r: '#F05454', s: '#26D07C', r00: '#00AAFF', r50: '#006EAA',
  countdown: '#C0C0C0', countdownWarn: '#FF4500',
  entry: '#1E90FF', sl: '#FF0000', tp: '#32CD32',
};

const lineOpts = (color, width = 1, style = LineStyle.Solid) => ({
  color, lineWidth: width, lineStyle: style, priceLineVisible: false, lastValueVisible: false,
  crosshairMarkerVisible: false, pointMarkersVisible: false,
});

export class ChartView extends Emitter {
  constructor(root, { session, settings, strength }) {
    super();
    this.session = session;
    this.settings = settings;
    this.strength = strength;
    this.root = root;
    this.sym = null;
    this.tf = TF.M30;
    this.bars = [];
    this.gen = 0;
    this.pivotSrc = null; // H1 bars for the pivots when the chart is below H1
    this.pivot = null;
    this.priceLines = new Map();
    this.tradeLines = new Map();
    this.orderLines = { entry: null, sl: null, tp: null };
    this.orderState = null;
    this.drag = null;
    this.indDirty = true;
    this.build();
    this.timer = setInterval(() => this.everySecond(), 1000);
    session.on('quote', (q) => { if (q.symbolId === this.sym?.id) this.onQuote(q); });
    session.on('resynced', () => { if (this.sym) this.reloadRecent(); });
    strength.on('update', () => this.drawPairStrength());
    settings.on('change', () => this.applySettings());
  }

  // ---- building -------------------------------------------------------------------------

  build() {
    this.host = h('div', { class: 'chart-host' });
    // the bias block and the pair strength panel stack in the top-left corner: a phone is
    // too narrow for MT5's left / right corners without covering the newest candles
    this.biasEl = h('div', { class: 'ov-bias' });
    this.pssEl = h('div', { class: 'ov-pss' });
    this.msgEl = h('div', { class: 'ov ov-msg' });
    this.root.append(this.host, h('div', { class: 'ov ov-tl' }, this.biasEl, this.pssEl), this.msgEl);

    this.chart = createChart(this.host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#000000' }, textColor: '#C8CCD4', fontSize: 11,
        fontFamily: 'Roboto, system-ui, sans-serif', attributionLogo: true,
        panes: { separatorColor: '#2A2E39', separatorHoverColor: '#3A3F4D', enableResize: true },
      },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#2A2E39', scaleMargins: { top: 0.1, bottom: 0.08 } },
      // room right of the newest candle for the countdown and the round-number labels (MT5's chart shift)
      timeScale: { borderColor: '#2A2E39', timeVisible: true, secondsVisible: false, rightOffset: 13, barSpacing: 7, minBarSpacing: 0.8 },
      kineticScroll: { touch: true, mouse: false },
    });

    // every price-pane series centres its auto-scale on the bid, so together they keep the price mid-screen
    const centered = { autoscaleInfoProvider: (base) => this.centerOnPrice(base()) };
    this.lineOptsCentered = (color, width, style) => ({ ...lineOpts(color, width, style), ...centered });
    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: COLORS.up, downColor: COLORS.down, borderUpColor: COLORS.up, borderDownColor: COLORS.down,
      wickUpColor: COLORS.up, wickDownColor: COLORS.down, priceLineColor: COLORS.bid, priceLineWidth: 1, ...centered,
    });
    this.bb = ['up', 'mid', 'lo'].map(() => this.chart.addSeries(LineSeries, this.lineOptsCentered('#3CB371')));
    this.ema = this.chart.addSeries(LineSeries, this.lineOptsCentered('#FFFFFF', 2));
    this.mas = [];

    this.priceSegs = new SegmentsPrimitive();
    this.roundLines = new RoundLinesPrimitive();
    this.countdown = new CountdownPrimitive();
    this.candles.attachPrimitive(this.roundLines);
    this.candles.attachPrimitive(this.priceSegs);
    this.candles.attachPrimitive(this.countdown);

    const stoScale = () => ({ priceRange: { minValue: 0, maxValue: 100 } });
    this.stoMain = this.chart.addSeries(LineSeries, { ...lineOpts(COLORS.stoMain), lastValueVisible: true, priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, autoscaleInfoProvider: stoScale }, 1);
    this.stoSignal = this.chart.addSeries(LineSeries, { ...lineOpts(COLORS.stoSignal, 1, LineStyle.Dotted), priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, autoscaleInfoProvider: stoScale }, 1);
    for (const lv of [80, 50, 20]) {
      this.stoMain.createPriceLine({ price: lv, color: COLORS.level, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
    }
    this.oscSegs = new SegmentsPrimitive();
    this.stoMain.attachPrimitive(this.oscSegs);
    this.stoMarkers = createSeriesMarkers(this.stoMain, []);
    this.chart.panes()[0].setStretchFactor(0.78);
    this.chart.panes()[1]?.setStretchFactor(0.22);

    this.chart.timeScale().subscribeVisibleLogicalRangeChange(() => this.countdown.update());
    new ResizeObserver(() => {
      if (this.zoomPending && this.host.clientWidth > 0) requestAnimationFrame(() => this.initialZoom());
    }).observe(this.host);
    this.chart.subscribeClick((p) => this.onClick(p));
    this.setupDrag();
  }

  /** Time on the chart's axis for a UTC bar time. */
  ct(t) {
    const v = this.settings.v;
    return t + displayOffset(t, v.axisTime, v.dayMode);
  }

  get digits() { return this.session.digits(this.sym); }

  message(text) {
    setText(this.msgEl, text || '');
    this.msgEl.style.display = text ? '' : 'none';
  }

  // ---- loading ----------------------------------------------------------------------------

  async show(sym, tfId) {
    const gen = ++this.gen;
    this.sym = sym;
    this.tf = TF[tfId] || TF.M30;
    this.bars = [];
    this.pivotSrc = null;
    this.pivot = null;
    this.rnStepValue = 0;
    this.message(`Loading ${sym.name} ${this.tf.id}…`);
    this.clearSeries();
    this.session.watch('chart', [sym.id]);
    try {
      await this.session.details([sym.id]);
      const d = this.digits;
      this.candles.applyOptions({ priceFormat: { type: 'price', precision: d, minMove: 10 ** -d } });
      const bars = await this.session.bars(sym.id, this.tf, BAR_COUNT[this.tf.id], this.settings.v.dayMode);
      if (gen !== this.gen) return;
      this.bars = bars;
      if (!bars.length) { this.message(`No price history for ${sym.name}`); return; }
      this.message('');
      this.drawAll(true);
      this.emit('loaded', { sym, tf: this.tf });
      this.loadExtras(gen);
    } catch (e) {
      if (gen === this.gen) this.message(`Couldn't load ${sym.name}: ${e.message}`);
    }
  }

  /** Daily data for the pivots and the round-number spacing, after the candles show. */
  async loadExtras(gen) {
    const sym = this.sym;
    try {
      if (this.tf.sec < TF.H1.sec) {
        const h1 = await this.session.bars(sym.id, TF.H1, 80);
        if (gen !== this.gen) return;
        this.pivotSrc = h1;
      }
      this.updatePivots();
      const d1 = await this.session.nativeBars(sym.id, TF.D1N, 62);
      if (gen !== this.gen) return;
      this.computeRoundStep(d1.slice(0, -1));
      this.drawRound();
    } catch (e) {
      console.warn('chart extras', e.message);
    }
  }

  /** After a reconnect / the app waking up: fetch the latest bars and merge them in. */
  async reloadRecent() {
    const gen = this.gen;
    try {
      const fresh = await this.session.bars(this.sym.id, this.tf, 300, this.settings.v.dayMode);
      if (gen !== this.gen || !fresh.length) return;
      this.bars = mergeBars(this.bars, fresh).slice(-BAR_COUNT[this.tf.id]);
      if (this.pivotSrc) {
        const h1 = await this.session.bars(this.sym.id, TF.H1, 30);
        if (gen === this.gen) this.pivotSrc = mergeBars(this.pivotSrc, h1).slice(-120);
      }
      this.drawAll(false);
      this.updatePivots();
    } catch { /* keep the old bars */ }
  }

  clearSeries() {
    this.candles.setData([]);
    for (const s of [...this.bb, this.ema, this.stoMain, this.stoSignal, ...this.mas]) s.setData([]);
    this.priceSegs.set([]);
    this.oscSegs.set([]);
    this.stoMarkers.setMarkers([]);
    this.roundLines.set(null);
    this.countdown.set(null);
    for (const pl of this.priceLines.values()) this.candles.removePriceLine(pl);
    this.priceLines.clear();
    clear(this.biasEl);
    this.drawPairStrength();
  }

  // ---- drawing ----------------------------------------------------------------------------

  candle(b) {
    return { time: this.ct(b.t), open: b.o, high: b.h, low: b.l, close: b.c };
  }

  line(values, from = 0) {
    const out = [];
    for (let i = from; i < this.bars.length; i++) {
      const v = values[i];
      out.push(Number.isFinite(v) ? { time: this.ct(this.bars[i].t), value: v } : { time: this.ct(this.bars[i].t) });
    }
    return out;
  }

  /** Full redraw (full = also reset the view to the newest bars). */
  drawAll(full) {
    this.candles.setData(this.bars.map((b) => this.candle(b)));
    this.syncMaSeries();
    this.computeIndicators();
    const ind = this.settings.v.ind;
    const set = (series, values, on) => series.setData(on ? this.line(values) : []);
    set(this.bb[0], this.ind.bb.up, ind.bb.on);
    set(this.bb[1], this.ind.bb.mid, ind.bb.on);
    set(this.bb[2], this.ind.bb.lo, ind.bb.on);
    set(this.ema, this.ind.ema, ind.ema.on);
    this.mas.forEach((s, i) => set(s, this.ind.mas[i], true));
    set(this.stoMain, this.ind.sto.main, ind.stoch.on);
    set(this.stoSignal, this.ind.sto.signal, ind.stoch.on);
    this.drawDivergence();
    this.drawRound();
    this.drawCountdown();
    this.drawAskLine();
    if (full) this.initialZoom();
  }

  /**
   * Candle spacing for a fresh chart. While the chart has no width yet (still being laid out,
   * or the app in the background) the library squashes any spacing to the minimum, so it is
   * applied again once the width is known (everySecond).
   */
  initialZoom() {
    const ts = this.chart.timeScale();
    this.zoomPending = ts.width() === 0;
    ts.applyOptions({ barSpacing: 7, rightOffset: 13 });
    ts.scrollToRealTime();
  }

  /** The reset button: newest candles in view, normal zoom, both price scales back on auto. */
  resetView() {
    for (const pane of [0, 1]) {
      try { this.chart.priceScale('right', pane).setAutoScale(true); } catch { /* pane not there */ }
    }
    this.initialZoom();
    this.countdown.update();
  }

  /**
   * Auto-scale range made symmetric around the bid, so the current price sits mid-screen
   * ("Keep the price in the middle"). Only while the newest candle is on screen: looking back
   * in history scales to what is shown.
   */
  centerOnPrice(info) {
    if (!info?.priceRange || !this.settings.v.centerPrice || !this.bars.length) return info;
    const bid = this.lastQuote?.bid ?? this.bars[this.bars.length - 1].c;
    const range = this.chart.timeScale().getVisibleLogicalRange();
    const last = this.bars.length - 1;
    if (!(bid > 0) || !range || range.to < last || range.from > last) return info;
    const { minValue, maxValue } = info.priceRange;
    const half = Math.max(bid - minValue, maxValue - bid, 0);
    if (!(half > 0)) return info;
    return { priceRange: { minValue: bid - half, maxValue: bid + half }, margins: info.margins };
  }

  computeIndicators() {
    const ind = this.settings.v.ind;
    const c = this.bars.map((b) => b.c);
    this.ind = {
      bb: ind.bb.on ? bollinger(c, ind.bb.period, ind.bb.dev) : { up: [], mid: [], lo: [] },
      ema: ind.ema.on ? movingAverage(c, ind.ema.period, ind.ema.method) : [],
      mas: ind.mas.map((m) => movingAverage(c, m.period, m.method)),
      sto: ind.stoch.on ? stochDivergence(this.bars, { K: ind.stoch.K, D: ind.stoch.D, S: ind.stoch.S }) : { main: [], signal: [], arrows: [], lines: [] },
    };
  }

  syncMaSeries() {
    const want = this.settings.v.ind.mas;
    while (this.mas.length > want.length) this.chart.removeSeries(this.mas.pop());
    while (this.mas.length < want.length) this.mas.push(this.chart.addSeries(LineSeries, this.lineOptsCentered('#FFFFFF')));
    want.forEach((m, i) => this.mas[i].applyOptions({ color: m.color || '#FFA500', lineWidth: m.width || 1 }));
  }

  drawDivergence() {
    const st = this.settings.v.ind.stoch;
    const sto = this.ind.sto;
    if (!st.on) { this.priceSegs.set([]); this.oscSegs.set([]); this.stoMarkers.setMarkers([]); return; }
    const t = (i) => this.ct(this.bars[i].t);
    const priceSegs = [], oscSegs = [], markers = [];
    for (const ln of sto.lines) {
      const color = ln.bull ? COLORS.bullLine : COLORS.bearLine;
      if (st.priceLines) priceSegs.push({ t1: t(ln.q), v1: ln.price1, t2: t(ln.p), v2: ln.price2, color, dotted: !ln.regular });
      if (st.oscLines) oscSegs.push({ t1: t(ln.q), v1: ln.osc1, t2: t(ln.p), v2: ln.osc2, color, dotted: !ln.regular });
    }
    for (const a of sto.arrows) {
      markers.push(a.kind === 'bull'
        ? { time: t(a.i), position: 'belowBar', shape: 'arrowUp', color: COLORS.stoMain, size: 0.7 }
        : { time: t(a.i), position: 'aboveBar', shape: 'arrowDown', color: COLORS.stoSignal, size: 0.7 });
    }
    this.priceSegs.set(priceSegs);
    this.oscSegs.set(oscSegs);
    this.stoMarkers.setMarkers(markers);
  }

  /** Called on every price tick for the chart's symbol. */
  onQuote(q) {
    if (!this.bars.length) return;
    this.lastQuote = q;
    const utc = Math.floor(q.t / 1000);
    const dayMode = this.settings.v.dayMode;
    const kind = q.bid > 0 ? applyTick(this.bars, this.tf, q.bid, utc, dayMode) : null;
    if (this.pivotSrc && q.bid > 0) applyTick(this.pivotSrc, TF.H1, q.bid, utc, dayMode);
    if (kind === 'new') {
      if (this.bars.length > BAR_COUNT[this.tf.id] + 50) this.bars.splice(0, this.bars.length - BAR_COUNT[this.tf.id]);
      this.drawAll(false);
      this.updatePivots();
      this.emit('newBar');
    } else if (kind === 'update') {
      this.candles.update(this.candle(this.bars[this.bars.length - 1]));
      this.scheduleIndicatorUpdate();
    }
    this.drawAskLine();
    this.drawCountdown();
    this.updateBias();
    this.emit('quote', q);
  }

  /** Last-bar indicator values, at most 4 times a second. */
  scheduleIndicatorUpdate() {
    if (this.indTimer) return;
    this.indTimer = setTimeout(() => {
      this.indTimer = null;
      if (!this.bars.length) return;
      this.computeIndicators();
      const n = this.bars.length - 1;
      const time = this.ct(this.bars[n].t);
      const upd = (series, arr) => { if (Number.isFinite(arr[n])) series.update({ time, value: arr[n] }); };
      const ind = this.settings.v.ind;
      if (ind.bb.on) { upd(this.bb[0], this.ind.bb.up); upd(this.bb[1], this.ind.bb.mid); upd(this.bb[2], this.ind.bb.lo); }
      if (ind.ema.on) upd(this.ema, this.ind.ema);
      this.mas.forEach((s, i) => upd(s, this.ind.mas[i]));
      if (ind.stoch.on) { upd(this.stoMain, this.ind.sto.main); upd(this.stoSignal, this.ind.sto.signal); }
    }, 250);
  }

  drawAskLine() {
    const ask = this.lastQuote?.ask ?? this.session.quote(this.sym?.id)?.ask;
    const on = this.settings.v.ind.askLine && ask > 0;
    if (!on) {
      if (this.askLine) { this.candles.removePriceLine(this.askLine); this.askLine = null; }
      return;
    }
    if (!this.askLine) this.askLine = this.candles.createPriceLine({ price: ask, color: COLORS.ask, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: '' });
    else this.askLine.applyOptions({ price: ask });
  }

  everySecond() {
    if (this.zoomPending && this.chart.timeScale().width() > 0) this.initialZoom();
    this.drawCountdown();
  }

  drawCountdown() {
    const cd = this.settings.v.ind.countdown;
    if (!cd.on || !this.bars.length) { this.countdown.set(null); return; }
    const last = this.bars[this.bars.length - 1];
    const nowUtc = this.session.now() / 1000;
    const end = barEnd(last.t, this.tf, this.settings.v.dayMode);
    const remain = end - nowUtc;
    const bid = this.lastQuote?.bid ?? this.session.quote(this.sym.id)?.bid ?? last.c;
    const warn = cd.warnSec > 0 && remain > 0 && remain <= cd.warnSec;
    this.countdown.set({
      time: this.ct(last.t), price: bid,
      text: remain <= 0 ? 'Waiting for tick' : fmtCountdown(remain),
      color: warn ? COLORS.countdownWarn : COLORS.countdown,
    });
  }

  // ---- daily pivots & round numbers ---------------------------------------------------------

  pivotDays() {
    const dayMode = this.settings.v.dayMode;
    if (this.tf.sec >= DAY) return null;
    const src = this.pivotSrc || this.bars;
    if (!src.length) return null;
    return aggregateBars(src, TF.D1, dayMode); // every intraday timeframe nests in broker-clock days
  }

  updatePivots() {
    const pv = this.settings.v.ind.pivots;
    const days = pv.on ? this.pivotDays() : null;
    const price = this.bars.length ? this.bars[this.bars.length - 1].c : 0;
    this.pivot = days ? dailyPivots(days, price, pv.mode) : null;
    const d = this.digits;
    const want = new Map();
    if (this.pivot) {
      this.pivot.levels.forEach((price, k) => {
        if (!pv.level3 && (k === 0 || k === 6)) return;
        want.set(PIVOT_NAMES[k], { price: roundTo(price, d), k });
      });
    }
    for (const [name, pl] of this.priceLines) {
      if (!want.has(name)) { this.candles.removePriceLine(pl); this.priceLines.delete(name); }
    }
    for (const [name, { price, k }] of want) {
      const color = k === 3 ? COLORS.pp : k > 3 ? COLORS.r : COLORS.s;
      const opts = {
        price, color, lineWidth: k === 3 ? 2 : 1, lineStyle: k === 3 ? LineStyle.Solid : LineStyle.Dashed,
        axisLabelVisible: true, title: pv.labels ? name : '',
      };
      const pl = this.priceLines.get(name);
      if (pl) pl.applyOptions(opts); else this.priceLines.set(name, this.candles.createPriceLine(opts));
    }
    this.updateBias();
  }

  updateBias() {
    const pv = this.settings.v.ind.pivots;
    if (!this.pivot || !pv.on || (!pv.bias && !pv.yesterday)) { clear(this.biasEl); return; }
    const d = this.digits;
    const price = this.lastQuote?.bid ?? this.bars[this.bars.length - 1]?.c;
    const pp = this.pivot.pp;
    const bull = price > pp, flat = price === pp;
    const rows = [];
    if (pv.bias) {
      rows.push(h('div', { class: flat ? 'pp' : bull ? 'pos' : 'neg' },
        `Daily bias: ${flat ? 'NEUTRAL' : bull ? 'BULLISH' : 'BEARISH'}  (${flat ? 'at' : bull ? 'above' : 'below'} PP ${pp.toFixed(d)})`));
    }
    if (pv.yesterday) {
      rows.push(h('div', { class: 'muted' }, `Yesterday  H ${this.pivot.yH.toFixed(d)}  L ${this.pivot.yL.toFixed(d)}  C ${this.pivot.yC.toFixed(d)}`));
    }
    const key = rows.map((r) => r.textContent + r.className).join('|');
    if (key !== this.biasKey) { this.biasKey = key; clear(this.biasEl, rows); }
  }

  computeRoundStep(completedD1) {
    const sym = this.sym;
    const v = this.settings.v;
    const userDist = Number(v.roundDist[sym.plain]) || 0;
    const half = v.ind.round.half;
    if (userDist > 0) { this.rnStepValue = half ? 2 * userDist : userDist; this.rnSource = 'saved'; return; }
    const saved = store.get(RN_STEP_KEY, {});
    const adr = averageDailyRange(completedD1);
    const cls = rnClass({ name: sym.plain, base: sym.base, quote: sym.quote, category: sym.category });
    const step = rnStep({ cls, adr, digits: this.digits, price: this.bars[this.bars.length - 1]?.c, prevStep: saved[sym.plain] || 0 });
    if (adr > 0 && cls !== 'wide') { saved[sym.plain] = step; store.set(RN_STEP_KEY, saved); }
    this.rnStepValue = step;
    this.rnSource = 'auto';
    this.rnInfo = { cls, adr };
  }

  /** Distance between neighbouring round lines (what the "Round lines every" box shows). */
  roundDistance() {
    const half = this.settings.v.ind.round.half;
    return this.rnStepValue ? (half ? this.rnStepValue / 2 : this.rnStepValue) : 0;
  }

  drawRound() {
    const r = this.settings.v.ind.round;
    if (!r.on || !this.rnStepValue || !this.bars.length) { this.roundLines.set(null); return; }
    this.roundLines.set({
      step: this.rnStepValue, half: r.half, digits: this.digits, labels: r.labels,
      lastIndex: this.bars.length - 1, c00: COLORS.r00, c50: COLORS.r50,
    });
  }

  // ---- pair strength panel ------------------------------------------------------------------

  drawPairStrength() {
    const on = this.settings.v.ind.pairStrength.on;
    const sym = this.sym;
    if (!on || !sym) { clear(this.pssEl); this.pssEl.style.display = 'none'; return; }
    this.pssEl.style.display = '';
    const b = sym.base, q = sym.quote;
    const fx = CCY.includes(b) && CCY.includes(q) && b !== q;
    const head = h('div', { class: 'pss-head' }, h('b', {}, sym.name), h('span', {}, 'H1+H4 strength'));
    if (!fx) { clear(this.pssEl, head, h('div', { class: 'muted' }, 'not a major FX pair')); return; }
    const res = this.strength.result;
    const bv = this.strength.value(b), qv = this.strength.value(q);
    if (!res || res.loading || bv == null || qv == null) {
      clear(this.pssEl, head, h('div', { class: 'muted' }, `loading data… ${res?.readyPairs ?? 0}/${res?.resolvedPairs ?? 28} pairs`));
      return;
    }
    const st = pairStatus(bv, qv, this.settings.v.strength.minSpread);
    clear(this.pssEl, head,
      h('div', { class: 'pss-row' },
        h('span', {}, h('b', {}, b), ' ', h('span', { style: { color: strengthColor(bv, 1.5) } }, fmtSigned(bv, 2))),
        h('span', {}, h('b', {}, q), ' ', h('span', { style: { color: strengthColor(qv, 1.5) } }, fmtSigned(qv, 2)))),
      h('div', { class: `pss-chip ${st.kind}` }, h('b', {}, st.text), h('b', { style: { color: strengthColor(st.gap, 2.5) } }, fmtSigned(st.gap, 2))));
  }

  // ---- settings -----------------------------------------------------------------------------

  applySettings() {
    if (!this.sym || !this.bars.length) return;
    const ind = this.settings.v.ind;
    this.chart.panes()[1]?.setStretchFactor(ind.stoch.on ? 0.22 : 0.0001);
    if (this.sym && this.lastRoundKey !== JSON.stringify([this.settings.v.roundDist[this.sym.plain], ind.round.half])) {
      this.lastRoundKey = JSON.stringify([this.settings.v.roundDist[this.sym.plain], ind.round.half]);
      this.session.nativeBars(this.sym.id, TF.D1N, 62).then((d1) => { this.computeRoundStep(d1.slice(0, -1)); this.drawRound(); }).catch(() => {});
    }
    this.drawAll(false);
    this.updatePivots();
    this.drawPairStrength();
  }

  // ---- QuickLot lines -----------------------------------------------------------------------

  /** state: { visible, entry, entryShown, sl, tp, labels: { entry, sl, tp } } (prices or null). */
  setOrderLines(state) {
    this.orderState = state;
    const spec = { entry: COLORS.entry, sl: COLORS.sl, tp: COLORS.tp };
    for (const kind of ['entry', 'sl', 'tp']) {
      const price = state?.visible ? state[kind] : null;
      const show = price > 0 && (kind !== 'entry' || state.entryShown);
      let pl = this.orderLines[kind];
      if (!show) {
        if (pl) { this.candles.removePriceLine(pl); this.orderLines[kind] = null; }
        continue;
      }
      const opts = { price, color: spec[kind], lineWidth: 2, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: state.labels?.[kind] || '' };
      if (pl) pl.applyOptions(opts); else this.orderLines[kind] = this.candles.createPriceLine(opts);
    }
  }

  /** Lines of open positions and pending orders: [{ id, price, color, title, dashed }]. */
  setTradeLines(lines) {
    const want = new Map(lines.map((l) => [l.id, l]));
    for (const [id, pl] of this.tradeLines) {
      if (!want.has(id)) { this.candles.removePriceLine(pl); this.tradeLines.delete(id); }
    }
    for (const l of lines) {
      const opts = { price: l.price, color: l.color, lineWidth: 1, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: true, title: l.title };
      const pl = this.tradeLines.get(l.id);
      if (pl) pl.applyOptions(opts); else this.tradeLines.set(l.id, this.candles.createPriceLine(opts));
    }
    this.tradeLineData = lines;
  }

  onClick(param) {
    if (!param.point || this.drag?.moved) return;
    const y = param.point.y;
    let best = null;
    for (const l of this.tradeLineData || []) {
      const ly = this.candles.priceToCoordinate(l.price);
      if (ly == null) continue;
      const d = Math.abs(ly - y);
      if (d < 16 && (!best || d < best.d)) best = { d, l };
    }
    if (best) this.emit('tradeLineTap', best.l);
  }

  /** Dragging QuickLot's lines with a finger (or the mouse) instead of scrolling the chart. */
  setupDrag() {
    const el = this.host;
    const yOf = (e) => {
      const r = el.getBoundingClientRect();
      const p = e.touches ? e.touches[0] : e;
      return { x: p.clientX - r.left, y: p.clientY - r.top };
    };
    const start = (e) => {
      const st = this.orderState;
      if (!st?.visible) return;
      const { x, y } = yOf(e);
      const paneH = this.chart.panes()[0].getHeight();
      if (y > paneH || x > el.clientWidth - 60) return; // not in the price pane / on the price axis
      let best = null;
      for (const kind of ['entry', 'sl', 'tp']) {
        if (!this.orderLines[kind]) continue;
        const ly = this.candles.priceToCoordinate(st[kind]);
        if (ly == null) continue;
        const d = Math.abs(ly - y);
        if (d < 22 && (!best || d < best.d)) best = { d, kind };
      }
      if (!best) return;
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
      this.drag = { kind: best.kind, moved: false };
      this.chart.applyOptions({ handleScroll: false, handleScale: false });
    };
    const move = (e) => {
      if (!this.drag) return;
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
      const { y } = yOf(e);
      const price = this.candles.coordinateToPrice(y);
      if (price == null) return;
      this.drag.moved = true;
      this.emit('lineDrag', { kind: this.drag.kind, price: roundTo(price, this.digits) });
    };
    const end = (e) => {
      if (!this.drag) return;
      e.stopPropagation();
      const kind = this.drag.kind;
      setTimeout(() => { this.drag = null; }, 50);
      this.chart.applyOptions({ handleScroll: true, handleScale: true });
      this.emit('lineDragEnd', { kind });
    };
    el.addEventListener('touchstart', start, { capture: true, passive: false });
    el.addEventListener('touchmove', move, { capture: true, passive: false });
    el.addEventListener('touchend', end, { capture: true });
    el.addEventListener('touchcancel', end, { capture: true });
    el.addEventListener('mousedown', start, { capture: true });
    window.addEventListener('mousemove', move, { capture: true });
    window.addEventListener('mouseup', end, { capture: true });
  }

  /** ATR(14) of the chart's timeframe, for QuickLot's default stop distance. */
  atr() {
    const n = this.bars.length;
    if (n < 16) return 0;
    const a = atr(this.bars.map((b) => b.h), this.bars.map((b) => b.l), this.bars.map((b) => b.c), 14);
    return a[n - 1] || 0;
  }
}
