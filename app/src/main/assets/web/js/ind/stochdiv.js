// Port of the user's StochDivergence.mq5 (v2.10): Stochastic with regular and hidden
// divergence, FX5 rules, closed bars only. See docs/StochDivergence.md in the mt5-indicators
// repo for the reasoning; the rules below are kept line for line.
//
//   trough at p : main[p] <= main[p-1] && main[p] < main[p-2] && main[p] < main[p+1]
//   compared with: the first signal-line trough at least 5 bars back, then the first
//                  main-line trough at or before it
//   regular bull : low[p] < low[q] and main[p] > main[q]   (solid line)
//   hidden bull  : low[p] > low[q] and main[p] < main[q]   (dotted line)
//   (bearish mirrored on highs / peaks)

export const STOCH_DEFAULTS = { K: 5, D: 3, S: 3, maxBars: 2000, maxPivotDistance: 0 };

export function stochDivergence(bars, opts = {}) {
  const { K, D, S, maxBars, maxPivotDistance } = { ...STOCH_DEFAULTS, ...opts };
  const k = Math.max(1, K), d = Math.max(1, D), s = Math.max(1, S);
  const n = bars.length;
  const main = new Array(n).fill(NaN);
  const signal = new Array(n).fill(NaN);
  const result = { main, signal, arrows: [], lines: [] };
  if (n < k + s + d + 20) return result;

  const calcStart = maxBars > 0 ? Math.max(0, n - maxBars) : 0;
  const hhStart = Math.max(calcStart, k - 1);
  const mainStart = hhStart + s - 1;
  const sigStart = mainStart + d - 1;
  const HH = new Array(n).fill(0);
  const LL = new Array(n).fill(0);

  // Stochastic: same formula as MT5's built-in (Low/High, SMA signal)
  for (let i = hhStart; i < n; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = i - k + 1; j <= i; j++) {
      if (bars[j].h > hh) hh = bars[j].h;
      if (bars[j].l < ll) ll = bars[j].l;
    }
    HH[i] = hh;
    LL[i] = ll;
    if (i < mainStart) continue;
    let sumLow = 0, sumHigh = 0;
    for (let j = i - s + 1; j <= i; j++) {
      sumLow += bars[j].c - LL[j];
      sumHigh += HH[j] - LL[j];
    }
    main[i] = sumHigh === 0 ? 100 : (100 * sumLow) / sumHigh;
    if (i < sigStart) continue;
    let sum = 0;
    for (let j = i - d + 1; j <= i; j++) sum += main[j];
    signal[i] = sum / d;
  }

  const isTrough = (p) => main[p] <= main[p - 1] && main[p] < main[p - 2] && main[p] < main[p + 1];
  const isPeak = (p) => main[p] >= main[p - 1] && main[p] > main[p - 2] && main[p] > main[p + 1];

  const lastTrough = (p) => {
    for (let i = p - 5; i >= sigStart + 2; i--) {
      const v = signal[i];
      if (v <= signal[i + 1] && v <= signal[i + 2] && v <= signal[i - 1] && v <= signal[i - 2]) {
        for (let j = i; j >= mainStart + 2; j--) {
          const m = main[j];
          if (m <= main[j + 1] && m < main[j + 2] && m <= main[j - 1] && m < main[j - 2]) return j;
        }
        return -1;
      }
    }
    return -1;
  };

  const lastPeak = (p) => {
    for (let i = p - 5; i >= sigStart + 2; i--) {
      const v = signal[i];
      if (v >= signal[i + 1] && v >= signal[i + 2] && v >= signal[i - 1] && v >= signal[i - 2]) {
        for (let j = i; j >= mainStart + 2; j--) {
          const m = main[j];
          if (m >= main[j + 1] && m > main[j + 2] && m >= main[j - 1] && m > main[j - 2]) return j;
        }
        return -1;
      }
    }
    return -1;
  };

  // pivot bar p is confirmed by closed bar p + 1; the forming bar (n - 1) is never used
  const lastP = n - 3;
  for (let p = mainStart + 2; p <= lastP; p++) {
    if (isTrough(p)) {
      const q = lastTrough(p);
      if (q >= 0 && !(maxPivotDistance > 0 && p - q > maxPivotDistance)) {
        const regular = main[p] > main[q] && bars[p].l < bars[q].l;
        const hidden = main[p] < main[q] && bars[p].l > bars[q].l;
        if (regular || hidden) {
          result.arrows.push({ i: p, kind: 'bull', value: main[p] });
          result.lines.push({ kind: regular ? 'RB' : 'HB', bull: true, regular, q, p,
            price1: bars[q].l, price2: bars[p].l, osc1: main[q], osc2: main[p] });
        }
      }
    }
    if (isPeak(p)) {
      const q = lastPeak(p);
      if (q >= 0 && !(maxPivotDistance > 0 && p - q > maxPivotDistance)) {
        const regular = main[p] < main[q] && bars[p].h > bars[q].h;
        const hidden = main[p] > main[q] && bars[p].h < bars[q].h;
        if (regular || hidden) {
          result.arrows.push({ i: p, kind: 'bear', value: main[p] });
          result.lines.push({ kind: regular ? 'RS' : 'HS', bull: false, regular, q, p,
            price1: bars[q].h, price2: bars[p].h, osc1: main[q], osc2: main[p] });
        }
      }
    }
  }
  return result;
}
