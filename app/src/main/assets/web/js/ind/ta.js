// Standard indicators, calculated the way MetaTrader 5's built-ins do, so values match the
// user's MT5 charts. Inputs are plain arrays (oldest -> newest); outputs are arrays of the same
// length with NaN where MT5 shows nothing.

const nanArray = (n) => new Array(n).fill(NaN);

/** Simple moving average. */
export function sma(src, period) {
  const n = src.length;
  const out = nanArray(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += src[i];
    if (i >= period) sum -= src[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** MT5 iMA(MODE_EMA): seeded with the first price, then price * a + previous * (1 - a). */
export function ema(src, period) {
  const n = src.length;
  const out = nanArray(n);
  if (!n) return out;
  const a = 2 / (period + 1);
  out[0] = src[0];
  for (let i = 1; i < n; i++) out[i] = src[i] * a + out[i - 1] * (1 - a);
  return out;
}

/** MT5 iMA(MODE_SMMA): first value is the SMA, then (previous * (n - 1) + price) / n. */
export function smma(src, period) {
  const n = src.length;
  const out = nanArray(n);
  if (n < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += src[i];
  out[period - 1] = sum / period;
  for (let i = period; i < n; i++) out[i] = (out[i - 1] * (period - 1) + src[i]) / period;
  return out;
}

/** MT5 iMA(MODE_LWMA): linearly weighted, the newest bar weighs `period`. */
export function lwma(src, period) {
  const n = src.length;
  const out = nanArray(n);
  const wsum = (period * (period + 1)) / 2;
  for (let i = period - 1; i < n; i++) {
    let s = 0;
    for (let k = 0; k < period; k++) s += src[i - k] * (period - k);
    out[i] = s / wsum;
  }
  return out;
}

export function movingAverage(src, period, method) {
  switch (method) {
    case 'ema': return ema(src, period);
    case 'smma': return smma(src, period);
    case 'lwma': return lwma(src, period);
    default: return sma(src, period);
  }
}

/** MT5 Bollinger Bands: SMA middle, population standard deviation (divide by n). */
export function bollinger(close, period = 20, deviation = 2) {
  const n = close.length;
  const mid = sma(close, period);
  const up = nanArray(n);
  const lo = nanArray(n);
  for (let i = period - 1; i < n; i++) {
    let s = 0;
    for (let k = i - period + 1; k <= i; k++) s += (close[k] - mid[i]) ** 2;
    const sd = Math.sqrt(s / period);
    up[i] = mid[i] + deviation * sd;
    lo[i] = mid[i] - deviation * sd;
  }
  return { mid, up, lo };
}

/** MT5 iATR: simple average of the true range over `period` bars, first value at bar `period`. */
export function atr(high, low, close, period = 14) {
  const n = close.length;
  const out = nanArray(n);
  const tr = nanArray(n);
  for (let i = 1; i < n; i++) tr[i] = Math.max(high[i], close[i - 1]) - Math.min(low[i], close[i - 1]);
  let sum = 0;
  for (let i = 1; i < n; i++) {
    sum += tr[i];
    if (i > period) sum -= tr[i - period];
    if (i >= period) out[i] = sum / period;
  }
  return out;
}

/**
 * MT5 iADX (not the Wilder variant): +DM / -DM as a share of the bar's true range,
 * smoothed with an EMA of `period`, DX = 100 |+DI - -DI| / (+DI + -DI), ADX = EMA of DX.
 */
export function adx(high, low, close, period = 14) {
  const n = close.length;
  const pdi = nanArray(n);
  const ndi = nanArray(n);
  const out = nanArray(n);
  if (!n) return { adx: out, pdi, ndi };
  const a = 2 / (period + 1);
  pdi[0] = 0; ndi[0] = 0; out[0] = 0;
  for (let i = 1; i < n; i++) {
    let pos = high[i] - high[i - 1];
    let neg = low[i - 1] - low[i];
    if (pos < 0) pos = 0;
    if (neg < 0) neg = 0;
    if (pos > neg) neg = 0;
    else if (pos < neg) pos = 0;
    else { pos = 0; neg = 0; }
    const tr = Math.max(Math.abs(high[i] - low[i]), Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1]));
    const pd = tr !== 0 ? (100 * pos) / tr : 0;
    const nd = tr !== 0 ? (100 * neg) / tr : 0;
    pdi[i] = pd * a + pdi[i - 1] * (1 - a);
    ndi[i] = nd * a + ndi[i - 1] * (1 - a);
    const sum = pdi[i] + ndi[i];
    const dx = sum !== 0 ? 100 * Math.abs((pdi[i] - ndi[i]) / sum) : 0;
    out[i] = dx * a + out[i - 1] * (1 - a);
  }
  return { adx: out, pdi, ndi };
}
