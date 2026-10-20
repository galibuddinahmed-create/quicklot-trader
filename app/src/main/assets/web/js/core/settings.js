// User settings, saved on the phone. Defaults follow the user's MT5 template
// "regular currency pair ltf" and QuickLot Panel's inputs.

import { Emitter, store } from './util.js';

const KEY = 'ql.settings';

export const DEFAULTS = {
  // clocks: day boundary for H4 / D1 / pivots, and the chart's time axis
  dayMode: 'ny', // 'ny' = New York close (Fusion MT5), 'utc'
  axisTime: 'broker', // 'broker' | 'phone' | 'utc'

  // QuickLot
  riskPct: 0.5,
  tpMultiplier: 1,
  autoTp: true,
  slAtrMultiple: 1.5,
  askBeforeSending: true,
  commentTimeframe: true,
  commission: {}, // typed one-way commission per lot, by symbol, when the broker sends none

  // chart
  lastSymbol: 'EURUSD',
  lastTf: 'M30',
  tfBar: ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'], // timeframes pinned to the chart's top row
  centerPrice: true, // auto-scale keeps the current price in the middle of the chart
  ind: {
    bb: { on: true, period: 20, dev: 2, color: '#3CB371' },
    ema: { on: true, period: 200, method: 'ema', color: '#FFFFFF', width: 2 },
    mas: [], // extra moving averages: { period, method, color, width }
    pivots: { on: true, mode: 'fib', level3: true, labels: true, bias: true, yesterday: true },
    round: { on: true, half: true, labels: true },
    stoch: { on: true, K: 5, D: 3, S: 3, priceLines: true, oscLines: true },
    countdown: { on: true, warnSec: 30 },
    pairStrength: { on: true },
    askLine: true,
  },
  roundDist: {}, // per-instrument distance between round lines, by symbol

  strength: { minSpread: 1.0 },
  // practice with live prices: raw-account costs around OANDA's mid price
  live: { spreadFactor: 1, commission: 2.25 }, // spread x typical raw spread; USD per lot, one way
  favorites: ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF', 'EURJPY', 'GBPJPY', 'XAUUSD'],
  keepScreenOn: false,
};

function merge(base, extra) {
  if (Array.isArray(base)) return Array.isArray(extra) ? extra : base;
  if (base && typeof base === 'object') {
    const out = { ...base };
    if (extra && typeof extra === 'object') {
      for (const k of Object.keys(extra)) out[k] = k in base ? merge(base[k], extra[k]) : extra[k];
    }
    return out;
  }
  return extra === undefined ? base : extra;
}

class Settings extends Emitter {
  constructor() {
    super();
    this.v = merge(DEFAULTS, store.get(KEY, {}));
  }

  /** Changes settings with fn(v) and saves them. */
  update(fn) {
    fn(this.v);
    store.set(KEY, this.v);
    this.emit('change', this.v);
  }

  reset() {
    this.v = merge(DEFAULTS, {});
    store.set(KEY, this.v);
    this.emit('change', this.v);
  }
}

export const settings = new Settings();
