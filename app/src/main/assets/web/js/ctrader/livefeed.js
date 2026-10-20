// Live prices for "live practice": the middle of OANDA's demo bid / ask (free demo account +
// API token), polled every second, plus OANDA's candle history (mid prices, days aligned to the
// New York 17:00 close like Fusion MT5). Only prices are taken from OANDA - the spread and
// commission are the app's own raw-account values, and trades are filled by the practice server.
// OANDA's REST API sends CORS headers, so the page can call it directly.

const HOST = 'https://api-fxpractice.oanda.com';
const POLL_MS = 1000;
const MAX_CANDLES = 5000;

// OANDA granularity for each cTrader trendbar period used by the app
export const GRANULARITY = { 1: 'M1', 2: 'M2', 4: 'M4', 5: 'M5', 6: 'M10', 7: 'M15', 8: 'M30', 9: 'H1', 10: 'H4', 12: 'D' };

const FX = ['EUR_USD', 'GBP_USD', 'AUD_USD', 'NZD_USD', 'USD_JPY', 'USD_CAD', 'USD_CHF', 'EUR_GBP', 'EUR_JPY', 'EUR_CHF', 'EUR_AUD',
  'EUR_NZD', 'EUR_CAD', 'GBP_JPY', 'GBP_CHF', 'GBP_AUD', 'GBP_NZD', 'GBP_CAD', 'AUD_JPY', 'AUD_NZD', 'AUD_CAD', 'AUD_CHF', 'NZD_JPY',
  'NZD_CAD', 'NZD_CHF', 'CAD_JPY', 'CAD_CHF', 'CHF_JPY'];

// OANDA name -> the app's (Fusion-style) name, base / quote asset, category, lot size in units
const OTHERS = {
  XAU_USD: ['XAUUSD', 'XAU', 'USD', 'Metals', 100],
  XAG_USD: ['XAGUSD', 'XAG', 'USD', 'Metals', 5000],
  WTICO_USD: ['XTIUSD', 'XTI', 'USD', 'Energy', 100],
  BCO_USD: ['XBRUSD', 'XBR', 'USD', 'Energy', 100],
  US30_USD: ['US30', 'US30', 'USD', 'Indices', 1],
  NAS100_USD: ['NAS100', 'NAS100', 'USD', 'Indices', 1],
  SPX500_USD: ['US500', 'US500', 'USD', 'Indices', 1],
  DE30_EUR: ['GER40', 'GER40', 'EUR', 'Indices', 1],
  DE40_EUR: ['GER40', 'GER40', 'EUR', 'Indices', 1],
  UK100_GBP: ['UK100', 'UK100', 'GBP', 'Indices', 1],
  JP225_USD: ['JP225', 'JP225', 'USD', 'Indices', 1],
};

// Typical raw-account spreads (ECN / Fusion "Zero"-style), in pips for FX and in price for the rest.
// The More screen scales them with "spread × factor".
const RAW_SPREAD_PIPS = {
  EURUSD: 0.1, USDJPY: 0.2, GBPUSD: 0.3, AUDUSD: 0.2, NZDUSD: 0.4, USDCAD: 0.4, USDCHF: 0.4, EURGBP: 0.4, EURJPY: 0.5,
  EURCHF: 0.6, EURAUD: 0.8, EURNZD: 1.3, EURCAD: 0.9, GBPJPY: 0.9, GBPCHF: 1.0, GBPAUD: 1.1, GBPNZD: 1.8, GBPCAD: 1.3,
  AUDJPY: 0.6, AUDNZD: 0.9, AUDCAD: 0.7, AUDCHF: 0.8, NZDJPY: 0.8, NZDCAD: 1.0, NZDCHF: 1.0, CADJPY: 0.7, CADCHF: 0.9, CHFJPY: 1.0,
};
const RAW_SPREAD_PRICE = { XAUUSD: 0.12, XAGUSD: 0.015, XTIUSD: 0.03, XBRUSD: 0.03, US30: 1.6, NAS100: 1.2, US500: 0.4, GER40: 1.0, UK100: 0.9, JP225: 7 };

/** OANDA times: RFC 3339 with nanoseconds ("2026-10-20T12:00:00.000000000Z") or UNIX ("1792540800.000000000"). */
export function parseTime(s) {
  const str = String(s);
  if (!str.includes('T')) return Math.floor(Number(str));
  return Math.floor(Date.parse(str.replace(/\.(\d{3})\d*Z$/, '.$1Z')) / 1000);
}

/** OANDA candles (mid prices) -> the app's bars, oldest first. */
export function parseCandles(json) {
  return (json?.candles || []).filter((c) => c.mid).map((c) => ({
    t: parseTime(c.time), o: Number(c.mid.o), h: Number(c.mid.h), l: Number(c.mid.l), c: Number(c.mid.c), v: Number(c.volume) || 0,
  })).sort((a, b) => a.t - b.t);
}

/** The app's symbol list from OANDA's instruments for the account (what this OANDA region offers). */
export function buildSymbols(instruments) {
  const byName = new Map(instruments.map((i) => [i.name, i]));
  const out = [];
  let id = 1;
  const seen = new Set();
  for (const name of [...FX, ...Object.keys(OTHERS)]) {
    const ins = byName.get(name);
    if (!ins) continue;
    const fx = FX.includes(name);
    const [plain, base, quote, category, lotUnits] = fx
      ? [name.replace('_', ''), name.slice(0, 3), name.slice(4), 'Forex', 100000]
      : OTHERS[name];
    if (seen.has(plain)) continue;
    seen.add(plain);
    const digits = Number(ins.displayPrecision);
    const pipPosition = -Number(ins.pipLocation);
    const lotSize = lotUnits * 100;
    const minVolume = Math.max(1, Math.round(lotSize / 100)); // 0.01 lot
    out.push({
      symbolId: id++, name: plain, oanda: name, base, quote, category, digits, pipPosition, lotSize,
      minVolume, stepVolume: minVolume, maxVolume: lotSize * 1000,
      rawSpread: fx ? (RAW_SPREAD_PIPS[plain] ?? 1.0) * 10 ** -pipPosition : (RAW_SPREAD_PRICE[plain] ?? 10 ** -pipPosition * 10),
      commissionable: fx || category === 'Metals',
    });
  }
  return out;
}

export class OandaFeed {
  constructor(token, fetchFn = (...a) => globalThis.fetch(...a)) {
    this.token = token;
    this.fetch = fetchFn;
    this.prices = new Map(); // OANDA name -> { mid, tradeable, t }
    this.listeners = new Set();
    this.symbols = [];
    this.timer = null;
  }

  async get(path) {
    let r;
    try {
      r = await this.fetch(HOST + path, { headers: { Authorization: `Bearer ${this.token}` } });
    } catch {
      throw new Error('Could not reach OANDA - check the internet connection');
    }
    if (r.status === 401 || r.status === 403) throw new Error('OANDA did not accept the API token. Generate a new one under "Manage API Access" and paste it again.');
    if (!r.ok) throw new Error(`OANDA answered ${r.status}`);
    return r.json();
  }

  async init() {
    const acc = await this.get('/v3/accounts');
    this.accountId = acc.accounts?.[0]?.id;
    if (!this.accountId) throw new Error('No OANDA demo account found for this token');
    const ins = await this.get(`/v3/accounts/${this.accountId}/instruments`);
    this.symbols = buildSymbols(ins.instruments || []);
    if (!this.symbols.length) throw new Error('OANDA returned no currency pairs for this account');
    await this.poll();
    this.timer = setInterval(() => {
      if (this.paused || this.polling) return;
      this.polling = true;
      this.poll().catch(() => {}).finally(() => { this.polling = false; });
    }, POLL_MS);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  async poll() {
    const names = this.symbols.map((s) => s.oanda).join(',');
    const json = await this.get(`/v3/accounts/${this.accountId}/pricing?instruments=${encodeURIComponent(names)}`);
    const changed = [];
    for (const p of json.prices || []) {
      const bid = Number(p.bids?.[0]?.price ?? p.closeoutBid);
      const ask = Number(p.asks?.[0]?.price ?? p.closeoutAsk);
      if (!(bid > 0) || !(ask > 0)) continue;
      const mid = (bid + ask) / 2;
      const prev = this.prices.get(p.instrument);
      const tradeable = p.status ? p.status === 'tradeable' : p.tradeable !== false;
      this.prices.set(p.instrument, { mid, tradeable, t: parseTime(p.time) });
      if (!prev || prev.mid !== mid) changed.push(p.instrument);
    }
    for (const fn of this.listeners) fn(changed);
  }

  onPrices(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  mid(sym) { return this.prices.get(sym.oanda)?.mid ?? null; }
  tradeable(sym) { return this.prices.get(sym.oanda)?.tradeable !== false; }

  /** Up to `count` mid-price bars of `period` ending at `toSec` (newest last). */
  async candles(sym, period, count, toSec) {
    const gran = GRANULARITY[period];
    if (!gran) return [];
    // OANDA refuses a "to" in the future, so "up to now" leaves it out
    const to = toSec < Date.now() / 1000 - 5 ? `&to=${encodeURIComponent(new Date(Math.floor(toSec) * 1000).toISOString())}` : '';
    const q = `price=M&granularity=${gran}&count=${Math.min(MAX_CANDLES, Math.max(1, count))}${to}` +
      '&dailyAlignment=17&alignmentTimezone=America%2FNew_York&weeklyAlignment=Sunday';
    return parseCandles(await this.get(`/v3/instruments/${sym.oanda}/candles?${q}`));
  }
}
