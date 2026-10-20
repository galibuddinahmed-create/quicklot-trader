// Candles: decoding cTrader trendbars, building H4 / D1 on the broker clock, live updates.
// A bar is { t (open time, UTC seconds), o, h, l, c, v }. Arrays run oldest -> newest and the
// last bar is the one still forming, as in MT5.

import { roundTo } from './util.js';
import { barStart } from './time.js';

/** cTrader sends low plus deltas, in 1/100000 of a price unit. */
export function decodeTrendbar(tb, digits) {
  const low = Number(tb.low) || 0;
  const px = (v) => roundTo((low + (Number(v) || 0)) / 1e5, digits);
  return {
    t: Number(tb.utcTimestampInMinutes) * 60,
    o: px(tb.deltaOpen),
    h: px(tb.deltaHigh),
    l: px(0),
    c: px(tb.deltaClose),
    v: Number(tb.volume) || 0,
  };
}

/** Merges bars of a smaller timeframe into `tf` bars (open of the first, close of the last). */
export function aggregateBars(bars, tf, dayMode) {
  const out = [];
  for (const b of bars) {
    const t = barStart(b.t, tf, dayMode);
    const last = out[out.length - 1];
    if (last && last.t === t) {
      if (b.h > last.h) last.h = b.h;
      if (b.l < last.l) last.l = b.l;
      last.c = b.c;
      last.v += b.v;
    } else if (!last || t > last.t) {
      out.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    }
  }
  return out;
}

/** Sorted union of two bar lists; on equal times the bar from `newer` wins. */
export function mergeBars(older, newer) {
  const byTime = new Map();
  for (const b of older) byTime.set(b.t, b);
  for (const b of newer) byTime.set(b.t, b);
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

/**
 * Applies a bid to the forming bar, or starts a new bar when the tick is past its end.
 * Returns 'new', 'update' or null (tick older than the last bar).
 */
export function applyTick(bars, tf, price, utc, dayMode) {
  if (!bars.length || !(price > 0)) return null;
  const t = barStart(utc, tf, dayMode);
  const last = bars[bars.length - 1];
  if (t > last.t) {
    bars.push({ t, o: price, h: price, l: price, c: price, v: 1 });
    return 'new';
  }
  if (t < last.t) return null;
  if (price > last.h) last.h = price;
  if (price < last.l) last.l = price;
  last.c = price;
  last.v += 1;
  return 'update';
}

export const closes = (bars) => bars.map((b) => b.c);
export const highs = (bars) => bars.map((b) => b.h);
export const lows = (bars) => bars.map((b) => b.l);
