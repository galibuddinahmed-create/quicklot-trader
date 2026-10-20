// Port of the user's Include/RoundNumberStep.mqh (DailyPivots' round-number spacing).
// The "00" spacing is always a power of ten; "50" levels sit halfway. Each class starts from the
// level traders watch and moves a power of ten only when the average daily range doesn't fit.

export const RN_ADR_DAYS = 60;
const RN_MIN_DAYS = 5;
const RN_FIT_LO = 0.2;
const RN_FIT_HI = 4.0;
const RN_FIT_HI_IDX = 8.0;
export const RN_WIDE_STEP = 1000;
export const MAX_ROUND_LINES = 200;

const RN_FIAT = new Set('USD EUR GBP JPY CHF CAD AUD NZD SEK NOK DKK PLN HUF CZK TRY ZAR MXN SGD HKD CNH CNY ILS RUB BRL INR IDR KRW THB'.split(' '));
const RN_WIDE_NAMES = ['US30', 'DJ30', 'WS30', 'DJI', 'NAS100', 'US100', 'USTEC', 'NDX', 'HK50', 'HK33', 'HSI'];

/** 'forex' | 'oil' | 'wide' | 'index' | 'other', from the name, base/quote assets and category. */
export function rnClass({ name, base, quote, category }) {
  if (base && quote && base !== quote && base.length === 3 && quote.length === 3 && RN_FIAT.has(base) && RN_FIAT.has(quote)) return 'forex';
  const n = String(name || '').toUpperCase();
  const cat = String(category || '').toUpperCase();
  if (n.startsWith('XTI') || n.startsWith('XBR') || n.includes('WTI') || n.includes('BRENT') || n.includes('OIL')) return 'oil';
  if (RN_WIDE_NAMES.some((w) => n.includes(w))) return 'wide';
  if (cat.includes('INDIC') || cat.includes('INDEX')) return 'index';
  return 'other';
}

/** Mean high - low of the completed daily bars (today excluded); 0 when fewer than 5. */
export function averageDailyRange(completedD1) {
  const days = completedD1.slice(-RN_ADR_DAYS);
  if (days.length < RN_MIN_DAYS) return 0;
  return days.reduce((s, b) => s + (b.h - b.l), 0) / days.length;
}

const pow10 = (x) => 10 ** Math.round(Math.log10(x));

/**
 * Spacing of the 00 levels. prevStep = the spacing remembered for the symbol (kept while the
 * range still fits, so a symbol near a boundary doesn't flip from day to day).
 */
export function rnStep({ cls, adr, digits, price, prevStep = 0 }) {
  const point = 10 ** -digits;
  const pips100 = 100 * ((digits === 3 || digits === 5) ? 10 * point : point);
  if (cls === 'wide') return RN_WIDE_STEP;
  if (!(adr > 0)) {
    if (cls === 'forex') return pips100;
    if (cls === 'index') return 100;
    if (cls === 'oil') return 1;
    return price > 0 ? 10 ** (Math.floor(Math.log10(price)) - 1) : 0;
  }
  let step = prevStep > 0 ? prevStep : 0;
  if (step <= 0) {
    if (cls === 'forex') step = pips100;
    else if (cls === 'index') step = 100;
    else if (cls === 'oil') step = 1;
    else step = pow10(adr);
  }
  const hi = cls === 'index' || cls === 'oil' ? RN_FIT_HI_IDX : RN_FIT_HI;
  for (let g = 0; g < 12 && adr > hi * step; g++) step *= 10;
  for (let g = 0; g < 12 && adr < RN_FIT_LO * step; g++) step /= 10;
  return pow10(step);
}

/**
 * Round levels inside [lo, hi]. With 50s on, every other line is a 00 (major). Zoomed far out
 * the 50s are dropped first, then everything, so there are never more than MAX_ROUND_LINES.
 */
export function roundLevels(lo, hi, step, showHalf, digits) {
  if (!(hi > lo) || !(step > 0)) return [];
  const half = showHalf && (hi - lo) / (step / 2) <= MAX_ROUND_LINES;
  const s = half ? step / 2 : step;
  if ((hi - lo) / s > MAX_ROUND_LINES) return [];
  const out = [];
  const first = Math.ceil(lo / s - 1e-9);
  const last = Math.floor(hi / s + 1e-9);
  for (let n = first; n <= last; n++) {
    const price = Number((n * s).toFixed(digits));
    out.push({ price, major: !half || n % 2 === 0 });
  }
  return out;
}
