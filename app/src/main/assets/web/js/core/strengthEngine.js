// Keeps the 28-pair currency strength up to date while the app runs: loads H1 history for every
// pair, extends the forming bar with each price tick, and recalculates every 5 seconds (every
// second while loading), like CurrencyStrengthMatrix's timer. H4 and D1 come from the H1 bars.

import { Emitter } from './util.js';
import { TF } from './time.js';
import { aggregateBars, applyTick, mergeBars } from './bars.js';
import { PAIRS, ccyIndex, calculateStrength, scanTrades, STRENGTH_DEFAULTS } from '../ind/strength.js';

const H1_BARS = 600; // ~5 weeks: enough for the EMA50 / ADX warm-up and 150 H4 bars
const REFRESH_SEC = 5;

export class StrengthEngine extends Emitter {
  constructor(session, settings) {
    super();
    this.session = session;
    this.settings = settings;
    this.pairs = [];
    this.result = null;
    this.rows = [];
    this.timer = null;
    this.ticks = 0;
    this.offs = [];
    this.generation = 0;
  }

  get options() {
    return { ...STRENGTH_DEFAULTS, minSpread: this.settings.v.strength.minSpread };
  }

  /** (Re)starts for the current account. */
  start() {
    this.stop();
    const gen = ++this.generation;
    const s = this.session;
    this.startedAt = Date.now();
    this.pairs = [];
    for (const name of PAIRS) {
      const sym = s.findPair(name);
      if (!sym) continue;
      this.pairs.push({ name, sym, bi: ccyIndex(name.slice(0, 3)), qi: ccyIndex(name.slice(3)), h1: null });
    }
    this.byId = new Map(this.pairs.map((p) => [p.sym.id, p]));
    this.available = new Set(this.pairs.map((p) => p.name));
    s.watch('strength', this.pairs.map((p) => p.sym.id));
    this.offs.push(s.on('quote', (q) => this.onQuote(q)));
    this.offs.push(s.on('resynced', () => this.resync()));
    this.offs.push(this.settings.on('change', () => this.recalc()));
    this.timer = setInterval(() => {
      this.ticks++;
      if (this.ticks >= REFRESH_SEC || !this.result || this.result.loading) this.recalc();
    }, 1000);
    this.load(gen);
  }

  stop() {
    this.generation++;
    clearInterval(this.timer);
    this.timer = null;
    for (const off of this.offs) off();
    this.offs = [];
    this.session.unwatch('strength');
  }

  async load(gen) {
    for (const p of this.pairs) {
      if (gen !== this.generation) return;
      try {
        p.h1 = await this.session.bars(p.sym.id, TF.H1, H1_BARS);
      } catch (e) {
        console.warn('strength: no history for', p.name, e.message);
      }
    }
    this.recalc();
  }

  /** After a reconnect or the app coming back: patch in the bars missed meanwhile. */
  async resync() {
    const gen = this.generation;
    for (const p of this.pairs) {
      if (gen !== this.generation) return;
      if (!p.h1) continue;
      try {
        const fresh = await this.session.bars(p.sym.id, TF.H1, 60);
        p.h1 = mergeBars(p.h1, fresh).slice(-H1_BARS);
      } catch { /* keep what we have */ }
    }
    this.recalc();
  }

  onQuote(q) {
    const p = this.byId?.get(q.symbolId);
    if (!p?.h1 || !(q.bid > 0)) return;
    applyTick(p.h1, TF.H1, q.bid, Math.floor(q.t / 1000), this.settings.v.dayMode);
  }

  recalc() {
    this.ticks = 0;
    if (!this.pairs.length) return;
    const o = this.options;
    const dayMode = this.settings.v.dayMode;
    const prim = [], conf = [];
    const d1 = new Map();
    for (const p of this.pairs) {
      prim.push({ bi: p.bi, qi: p.qi, bars: p.h1 });
      conf.push({ bi: p.bi, qi: p.qi, bars: p.h1 ? aggregateBars(p.h1, TF.H4, dayMode) : null });
    }
    this.result = calculateStrength({
      prim, conf, resolvedPairs: this.pairs.length, elapsedSec: (Date.now() - this.startedAt) / 1000,
    }, o);
    const info = (name) => {
      const p = this.pairs.find((x) => x.name === name);
      if (!p?.h1) return null;
      if (!d1.has(name)) d1.set(name, aggregateBars(p.h1, TF.D1, dayMode));
      return { primBars: p.h1, d1: d1.get(name), digits: this.session.digits(p.sym) };
    };
    this.rows = scanTrades(this.result, this.available, info, o);
    this.emit('update', { result: this.result, rows: this.rows });
  }

  /** Strength of one currency (or null), for the chart's pair panel. */
  value(ccy) {
    const i = ccyIndex(ccy);
    if (i < 0 || !this.result || this.result.loading || !this.result.valid[i]) return null;
    return this.result.strength[i];
  }
}
