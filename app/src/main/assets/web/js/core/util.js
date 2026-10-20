// Small helpers shared by every module. No DOM access here, so the math modules
// that import it also run under Node for the tests.

export class Emitter {
  constructor() { this._handlers = new Map(); }
  on(name, fn) {
    if (!this._handlers.has(name)) this._handlers.set(name, new Set());
    this._handlers.get(name).add(fn);
    return () => this.off(name, fn);
  }
  off(name, fn) { this._handlers.get(name)?.delete(fn); }
  emit(name, ...args) {
    for (const fn of [...(this._handlers.get(name) || [])]) {
      try { fn(...args); } catch (e) { console.error(`handler for ${name} failed`, e); }
    }
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

/** Rounds to `digits` decimals without the 1.0000000002 tails. */
export function roundTo(x, digits) {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** Rounds down to a multiple of `step` (lot steps), tolerant of float noise. */
export function floorToStep(x, step) {
  if (!(step > 0)) return x;
  return Math.floor(x / step + 1e-9) * step;
}

export function decimalsOf(step) {
  const s = String(step);
  if (s.includes('e-')) return Number(s.split('e-')[1]);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

export function fmt(x, digits) {
  if (x == null || !Number.isFinite(x)) return '--';
  return x.toFixed(digits);
}

export function fmtSigned(x, digits) {
  if (x == null || !Number.isFinite(x)) return '--';
  return (x > 0 ? '+' : '') + x.toFixed(digits);
}

/** 12,345.67 */
export function fmtMoney(x, digits = 2) {
  if (x == null || !Number.isFinite(x)) return '--';
  return x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export const pad2 = (n) => String(n).padStart(2, '0');

/** 05:09, 1:05:09, 2d 01:05:09 - the CandleCountdown format. */
export function fmtCountdown(secs) {
  secs = Math.max(0, Math.floor(secs));
  const d = Math.floor(secs / 86400); secs %= 86400;
  const h = Math.floor(secs / 3600); secs %= 3600;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  if (d > 0) return `${d}d ${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`;
  return `${pad2(m)}:${pad2(s)}`;
}

/** Parses "1.234" or "1,234" typed on a phone keyboard; NaN when empty/invalid. */
export function parseNum(text) {
  if (text == null) return NaN;
  const t = String(text).trim().replace(',', '.');
  if (t === '' || t === '-' || t === '.') return NaN;
  return Number(t);
}

let uidCounter = 0;
export const uid = (prefix = 'id') => `${prefix}${Date.now().toString(36)}${(uidCounter++).toString(36)}`;

/** localStorage that never throws (private mode, quota, tests without a window). */
export const store = {
  get(key, fallback) {
    try {
      const raw = globalThis.localStorage?.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch { return fallback; }
  },
  set(key, value) {
    try { globalThis.localStorage?.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
  },
  remove(key) {
    try { globalThis.localStorage?.removeItem(key); } catch { /* storage unavailable */ }
  },
};

/** "EUR/USD", "EURUSD.m" -> "EURUSD" style key for matching broker names. */
export function plainSymbol(name) {
  return String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
