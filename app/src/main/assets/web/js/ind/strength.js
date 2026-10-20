// Port of the user's Include/CurrencyStrengthCore.mqh (CurrencyStrengthMatrix 2.80 /
// PairStrengthSpread 1.30) and CSM's scanner (move state, pivot hit, potential trades).
//
// Strength per currency on one timeframe: for each of the 28 pairs the 14-bar log return,
// divided by (ATR / price) * sqrt(14) ("expected moves"); added to the base currency and
// subtracted from the quote; averaged per currency, z-scored across the 8 currencies on every
// bar, then EMA-smoothed over the last 12 bars. H1 and H4 are blended 65 / 35.

import { atr, adx, ema } from './ta.js';
import { pivotHit } from './pivots.js';

export const CCY = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'NZD', 'CAD', 'CHF'];
export const PAIRS = [
  'EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD', 'USDJPY', 'USDCAD', 'USDCHF',
  'EURGBP', 'EURJPY', 'EURCHF', 'EURAUD', 'EURNZD', 'EURCAD',
  'GBPJPY', 'GBPCHF', 'GBPAUD', 'GBPNZD', 'GBPCAD',
  'AUDJPY', 'AUDNZD', 'AUDCAD', 'AUDCHF',
  'NZDJPY', 'NZDCAD', 'NZDCHF',
  'CADJPY', 'CADCHF',
  'CHFJPY',
];

export const STRENGTH_DEFAULTS = {
  roc: 14, primTF: 'H1', useMTF: true, confTF: 'H4', primaryWeight: 0.65,
  volNormalize: true, atrPeriod: 14, zScore: true, cap: 10, smooth: 3,
  minSpread: 1.0, loadTimeoutSec: 60,
  // scanner
  adxPeriod: 14, adxTrend: 23, adxSlope: 3, extEma: 50, stretchEarly: 1.5, stretchMax: 3.0,
};

export const ccyIndex = (c) => CCY.indexOf(c);

/** EMA warm-up length in bars (InpSmoothPeriod * 4). */
export function smoothBars(o) {
  return o.smooth > 1 ? o.smooth * 4 : 1;
}

/**
 * Normalized log return of one pair at bar shifts 0..m-1 (0 = forming bar).
 * All or nothing: null when any shift lacks data.
 */
export function pairReturnSeries(bars, o, m) {
  const n = bars.length;
  const need = o.roc + m;
  if (n < Math.max(need, o.roc + 1)) return null;
  let a = null;
  if (o.volNormalize) {
    if (n < o.atrPeriod + m) return null;
    a = atr(bars.map((b) => b.h), bars.map((b) => b.l), bars.map((b) => b.c), o.atrPeriod);
  }
  const ret = new Array(m);
  const sqrtN = Math.sqrt(o.roc);
  for (let k = 0; k < m; k++) {
    const c0 = bars[n - 1 - k].c;
    const cN = bars[n - 1 - k - o.roc].c;
    if (!(c0 > 0) || !(cN > 0)) return null;
    const logret = Math.log(c0 / cN);
    if (o.volNormalize) {
      const av = a[n - 1 - k];
      if (!(av > 0)) return null;
      ret[k] = logret / ((av / c0) * sqrtN);
    } else {
      ret[k] = logret * 100;
    }
  }
  return ret;
}

function zScoreSubset(v, has, cap) {
  let n = 0, mean = 0;
  for (let i = 0; i < CCY.length; i++) if (has[i]) { mean += v[i]; n++; }
  if (!n) return;
  mean /= n;
  let variance = 0;
  for (let i = 0; i < CCY.length; i++) if (has[i]) variance += (v[i] - mean) ** 2;
  const sd = Math.sqrt(variance / n);
  for (let i = 0; i < CCY.length; i++) {
    if (!has[i]) continue;
    if (sd <= 0) { v[i] = 0; continue; }
    let z = (v[i] - mean) / sd;
    if (z > cap) z = cap;
    if (z < -cap) z = -cap;
    v[i] = z;
  }
}

/**
 * Per-currency strength on one timeframe. pairs: [{ bi, qi, bars }] (currency indexes into CCY).
 * Returns { out, has, contributed }.
 */
export function strengthOnTF(pairs, o) {
  const m = smoothBars(o);
  const C = CCY.length;
  const sum = Array.from({ length: m }, () => new Array(C).fill(0));
  const cnt = new Array(C).fill(0);
  let contributed = 0;
  for (const p of pairs) {
    if (!p.bars) continue;
    const r = pairReturnSeries(p.bars, o, m);
    if (!r) continue;
    for (let k = 0; k < m; k++) {
      sum[k][p.bi] += r[k];
      sum[k][p.qi] -= r[k];
    }
    cnt[p.bi]++;
    cnt[p.qi]++;
    contributed++;
  }
  const has = cnt.map((c) => c > 0);
  const out = new Array(C).fill(0);
  const alpha = o.smooth > 1 ? 2 / (o.smooth + 1) : 1;
  for (let k = m - 1; k >= 0; k--) { // oldest bar -> current bar
    const row = sum[k].map((s, i) => (has[i] ? s / cnt[i] : 0));
    if (o.zScore) zScoreSubset(row, has, o.cap);
    for (let i = 0; i < C; i++) out[i] = k === m - 1 ? row[i] : out[i] + alpha * (row[i] - out[i]);
  }
  return { out, has, contributed };
}

/**
 * Blended strength. prim / conf: [{ bi, qi, bars }] on the primary / confirmation timeframe.
 * Values stay hidden (loading) until every resolved pair has data on every timeframe, or until
 * the load timeout, so a half-loaded first pass never shows.
 */
export function calculateStrength({ prim, conf, resolvedPairs, elapsedSec }, o) {
  const p = strengthOnTF(prim, o);
  const c = o.useMTF ? strengthOnTF(conf, o) : { out: [], has: [], contributed: 0 };
  const readyPairs = o.useMTF ? Math.min(p.contributed, c.contributed) : p.contributed;
  const complete = readyPairs >= resolvedPairs;
  const timedOut = elapsedSec >= o.loadTimeoutSec;
  const C = CCY.length;
  if (p.contributed < 3 || (!complete && !timedOut)) {
    return { loading: true, readyPairs, resolvedPairs, strength: new Array(C).fill(0), valid: new Array(C).fill(false) };
  }
  const w = Math.min(1, Math.max(0, o.primaryWeight));
  const blend = o.useMTF && c.contributed >= 3;
  const strength = new Array(C).fill(0);
  const valid = new Array(C).fill(false);
  for (let i = 0; i < C; i++) {
    valid[i] = p.has[i];
    if (!p.has[i]) continue;
    strength[i] = blend && c.has[i] ? w * p.out[i] + (1 - w) * c.out[i] : p.out[i];
  }
  return { loading: false, readyPairs, resolvedPairs, strength, valid };
}

/** Currency indexes, valid ones first, strongest to weakest. */
export function rankOrder(res) {
  const valid = [], invalid = [];
  for (let i = 0; i < CCY.length; i++) (res.valid[i] ? valid : invalid).push(i);
  valid.sort((a, b) => res.strength[b] - res.strength[a]);
  return { order: [...valid, ...invalid], validCount: valid.length };
}

/** Pair to trade "long strong / short weak": dir +1 = BUY the pair, -1 = SELL it. */
export function findTradablePair(strong, weak, available) {
  if (available.has(strong + weak)) return { pair: strong + weak, dir: 1 };
  if (available.has(weak + strong)) return { pair: weak + strong, dir: -1 };
  return null;
}

/**
 * CSM's PairMoveState on the primary timeframe, oriented to the trade direction:
 * RANGE (ADX below trend level), EXT (stretched past InpStretchMax ATR from EMA50),
 * PULL (pulled back past the EMA), EARLY (ADX rising, stretch <= 1.5), else RUN.
 */
export function pairMoveState(bars, dir, o) {
  const n = bars.length;
  if (n < Math.max(o.roc + 1, o.adxSlope + 2, o.atrPeriod + 1)) return null;
  const h = bars.map((b) => b.h), l = bars.map((b) => b.l), c = bars.map((b) => b.c);
  const a = adx(h, l, c, o.adxPeriod).adx;
  const e = ema(c, o.extEma);
  const t = atr(h, l, c, o.atrPeriod);
  const adxNow = a[n - 1], adxThen = a[n - 1 - o.adxSlope];
  const atrNow = t[n - 1];
  if (!(atrNow > 0) || !Number.isFinite(adxNow) || !Number.isFinite(e[n - 1])) return null;
  const s = (c[n - 1] - e[n - 1]) / atrNow;
  const stretch = dir >= 0 ? s : -s;
  let state;
  if (adxNow < o.adxTrend) state = 'RANGE';
  else if (stretch > o.stretchMax) state = 'EXT';
  else if (stretch < -0.3) state = 'PULL';
  else if (adxNow > adxThen && stretch <= o.stretchEarly) state = 'EARLY';
  else state = 'RUN';
  return { state, adx: adxNow, stretch };
}

/**
 * POTENTIAL TRADES: every pair whose strong currency is > 0, weak currency < 0 and gap >=
 * minSpread, sorted by gap. pairInfo(name) -> { primBars, d1, digits } or null.
 */
export function scanTrades(res, available, pairInfo, o) {
  const rows = [];
  if (res.loading) return rows;
  for (let s = 0; s < CCY.length; s++) {
    if (!res.valid[s] || res.strength[s] <= 0) continue;
    for (let w = 0; w < CCY.length; w++) {
      if (!res.valid[w] || res.strength[w] >= 0) continue;
      const gap = res.strength[s] - res.strength[w];
      if (gap < o.minSpread) continue;
      const tp = findTradablePair(CCY[s], CCY[w], available);
      if (!tp) continue;
      const info = pairInfo(tp.pair);
      const move = info?.primBars ? pairMoveState(info.primBars, tp.dir, o) : null;
      const piv = info?.d1 ? pivotHit(info.d1, tp.dir, info.digits) : null;
      rows.push({
        pair: tp.pair, dir: tp.dir, gap,
        state: move ? move.state : 'WAIT', adx: move?.adx ?? NaN, stretch: move?.stretch ?? NaN, ready: !!move,
        pivLevel: piv ? piv.level : -1, piv,
      });
    }
  }
  rows.sort((a, b) => b.gap - a.gap);
  return rows;
}

/** PairStrengthSpread's status chip for base value bv and quote value qv. */
export function pairStatus(bv, qv, minSpread) {
  const gap = bv - qv;
  const buyOpp = bv > 0 && qv < 0;
  const sellOpp = bv < 0 && qv > 0;
  if ((buyOpp || sellOpp) && Math.abs(gap) >= minSpread) return { text: buyOpp ? 'POTENTIAL BUY' : 'POTENTIAL SELL', kind: buyOpp ? 'pos' : 'neg', gap };
  if (buyOpp || sellOpp) return { text: `GAP < ${minSpread.toFixed(2)}`, kind: 'warn', gap };
  const text = bv >= 0 && qv >= 0 ? 'BOTH STRONG' : bv <= 0 && qv <= 0 ? 'BOTH WEAK' : 'NOT OPPOSED';
  return { text, kind: 'muted', gap };
}

/** Grey at 0 -> green (+) / red (-), full colour at |v| >= full (the indicators' ramp). */
export function strengthColor(v, full) {
  let norm = full > 0 ? v / full : 0;
  norm = Math.max(-1, Math.min(1, norm));
  const t = Math.abs(norm) ** 0.7;
  const from = [150, 155, 168];
  const to = norm >= 0 ? [38, 208, 124] : [240, 84, 84];
  const mix = from.map((f, i) => Math.round(f + (to[i] - f) * t));
  return `rgb(${mix[0]},${mix[1]},${mix[2]})`;
}
