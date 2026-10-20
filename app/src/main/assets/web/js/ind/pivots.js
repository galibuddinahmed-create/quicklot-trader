// Port of the user's DailyPivots.mq5 (v1.42) pivot math, plus CurrencyStrengthMatrix's
// "furthest pivot hit today" (PIVOT column). Days are broker-clock D1 bars, so pivots match
// Fusion Markets' MT5 (day ends at the New York close).
//
//   PP = (H + L + C) / 3 of the previous day, range = H - L
//   Fibonacci: R/S n = PP +/- range * 0.382 / 0.618 / 1.000
//   Standard : R1 = 2PP - L, S1 = 2PP - H, R2/S2 = PP +/- range, R3/S3 = PP +/- 2 range

import { roundTo } from '../core/util.js';

export const PIVOT_NAMES = ['S3', 'S2', 'S1', 'PP', 'R1', 'R2', 'R3'];

/** Levels ordered S3, S2, S1, PP, R1, R2, R3 (index 3 = PP). */
export function pivotLevels(h, l, c, mode = 'fib') {
  const pp = (h + l + c) / 3;
  const r = h - l;
  if (mode === 'fib') return [pp - r, pp - 0.618 * r, pp - 0.382 * r, pp, pp + 0.382 * r, pp + 0.618 * r, pp + r];
  return [pp - 2 * r, pp - r, 2 * pp - h, pp, 2 * pp - l, pp + r, pp + 2 * r];
}

/**
 * Today's levels from the broker-clock D1 bars (last = today, still forming) and the corner
 * block: bias (price above PP = bullish) and yesterday's H / L / C. null until two days exist.
 */
export function dailyPivots(d1, price, mode = 'fib') {
  if (!d1 || d1.length < 2) return null;
  const y = d1[d1.length - 2];
  const levels = pivotLevels(y.h, y.l, y.c, mode);
  const pp = levels[3];
  const bias = price > pp ? 'BULLISH' : price < pp ? 'BEARISH' : 'NEUTRAL';
  return { levels, pp, bias, yH: y.h, yL: y.l, yC: y.c, dayStart: d1[d1.length - 1].t };
}

/**
 * CurrencyStrengthMatrix's PivotHit: the furthest Fibonacci R (dir > 0, today's high) or
 * S (dir < 0, today's low) reached today, 1..3, 0 = none. Levels rounded to the symbol's
 * digits like the labels, so a high that touches the shown level counts.
 */
export function pivotHit(d1, dir, digits) {
  if (!d1 || d1.length < 2) return null;
  const y = d1[d1.length - 2];
  const today = d1[d1.length - 1];
  const rawPP = (y.h + y.l + y.c) / 3;
  const range = y.h - y.l;
  const fib = [0.382, 0.618, 1.0];
  const extreme = dir >= 0 ? today.h : today.l;
  const lv = [];
  let level = 0;
  for (let i = 0; i < 3; i++) {
    lv[i] = roundTo(rawPP + (dir >= 0 ? fib[i] : -fib[i]) * range, digits);
    if (dir >= 0 ? extreme >= lv[i] : extreme <= lv[i]) level = i + 1;
  }
  return { level, pp: roundTo(rawPP, digits), lv, extreme };
}
