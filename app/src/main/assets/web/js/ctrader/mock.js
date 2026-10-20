// Practice modes: a pretend cTrader server that runs inside the app. It speaks the same JSON
// messages as the real Open API, so every screen works the same way before Spotware has
// approved the app.
//
//  - "practice": made-up prices. Each currency has its own smooth random value in USD and a pair
//    is base / quote, so crosses, H1 and M5 all agree with each other.
//  - "live practice": real market prices (mid of OANDA's demo feed, livefeed.js) with the app's own
//    raw-account spread and commission around them. Trades are still filled here, not at a broker.

import { PT, TradeSide, OrderType, OrderStatus, PositionStatus, ExecutionType, CommissionType } from './protocol.js';
import { store } from '../core/util.js';
import { settings } from '../core/settings.js';
import { OandaFeed } from './livefeed.js';

const MONEY_DIGITS = 2;
const START_BALANCE = 10000;
const CATEGORY_NAMES = ['Forex', 'Metals', 'Energy', 'Indices'];

// value of one unit in USD around now, and how much it wanders (daily-ish volatility)
const VALUE = {
  USD: [1, 0.0035], EUR: [1.165, 0.0045], GBP: [1.335, 0.005], JPY: [1 / 151.2, 0.006], AUD: [0.655, 0.006],
  NZD: [0.575, 0.0065], CAD: [1 / 1.395, 0.004], CHF: [1 / 0.798, 0.005], XAU: [4150, 0.012], XTI: [62.4, 0.02],
  US30: [47250, 0.009], GER40: [24300 * 1.165, 0.01],
};

/** Made-up symbols for plain practice mode. rawSpread is in price units. */
function simulatedSymbols() {
  const fx = ['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD', 'USDJPY', 'USDCAD', 'USDCHF', 'EURGBP', 'EURJPY', 'EURCHF', 'EURAUD', 'EURNZD', 'EURCAD',
    'GBPJPY', 'GBPCHF', 'GBPAUD', 'GBPNZD', 'GBPCAD', 'AUDJPY', 'AUDNZD', 'AUDCAD', 'AUDCHF', 'NZDJPY', 'NZDCAD', 'NZDCHF', 'CADJPY', 'CADCHF', 'CHFJPY'];
  const list = fx.map((name, i) => {
    const jpy = name.endsWith('JPY');
    const pipPosition = jpy ? 2 : 4;
    const spreadPips = name === 'EURUSD' ? 0.1 : i < 7 ? 0.3 : 0.9;
    return {
      symbolId: i + 1, name, base: name.slice(0, 3), quote: name.slice(3), category: 'Forex',
      digits: jpy ? 3 : 5, pipPosition, lotSize: 10000000, minVolume: 100000, stepVolume: 100000, maxVolume: 1000000000,
      rawSpread: spreadPips * 10 ** -pipPosition, commission: [CommissionType.USD_PER_MILLION_USD, 30e8],
    };
  });
  list.push(
    { symbolId: 41, name: 'XAUUSD', base: 'XAU', quote: 'USD', category: 'Metals', digits: 2, pipPosition: 1, lotSize: 10000, minVolume: 100, stepVolume: 100, maxVolume: 10000000, rawSpread: 0.15, commission: [CommissionType.USD_PER_MILLION_USD, 30e8] },
    { symbolId: 42, name: 'XTIUSD', base: 'XTI', quote: 'USD', category: 'Energy', digits: 2, pipPosition: 2, lotSize: 100000, minVolume: 1000, stepVolume: 1000, maxVolume: 100000000, rawSpread: 0.03, commission: null },
    { symbolId: 43, name: 'US30', base: 'US30', quote: 'USD', category: 'Indices', digits: 2, pipPosition: 0, lotSize: 100, minVolume: 1, stepVolume: 1, maxVolume: 100000, rawSpread: 1.5, commission: null },
    { symbolId: 44, name: 'GER40', base: 'GER40', quote: 'EUR', category: 'Indices', digits: 2, pipPosition: 0, lotSize: 100, minVolume: 1, stepVolume: 1, maxVolume: 100000, rawSpread: 1.0, commission: null },
  );
  return list;
}

// ---- smooth deterministic noise (plain practice prices) -----------------------------------

function hash(seed, i) {
  let h = (seed * 374761393 + i * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296 * 2 - 1;
}

function valueNoise(seed, x) {
  const i = Math.floor(x);
  const f = x - i;
  const u = (1 - Math.cos(Math.PI * f)) / 2;
  return hash(seed, i) * (1 - u) + hash(seed, i + 1) * u;
}

// period (seconds) and weight of each layer of the random wander
const OCTAVES = [[30 * 86400, 2.2], [7 * 86400, 1.4], [2 * 86400, 0.9], [43200, 0.55], [14400, 0.32], [3600, 0.17], [900, 0.08], [240, 0.04], [60, 0.018]];

function logValue(ccy, t) {
  const [, vol] = VALUE[ccy];
  const seed = [...ccy].reduce((s, ch) => s * 31 + ch.charCodeAt(0), 7);
  let v = 0;
  for (let k = 0; k < OCTAVES.length; k++) v += OCTAVES[k][1] * valueNoise(seed + k * 101, t / OCTAVES[k][0]);
  return v * vol;
}

const usdValue = (ccy, t) => VALUE[ccy][0] * Math.exp(logValue(ccy, t) - (ccy === 'USD' ? 0 : logValue('USD', t)));

function simulatedMid(sym, t) {
  return usdValue(sym.base, t) / usdValue(sym.quote, t);
}

const SECS = { 1: 60, 2: 120, 3: 180, 4: 240, 5: 300, 6: 600, 7: 900, 8: 1800, 9: 3600, 10: 14400, 12: 86400 };

function encodeBar(t, o, h, l, c, v) {
  const lowI = Math.round(l * 1e5);
  return {
    utcTimestampInMinutes: Math.round(t / 60), low: lowI, deltaOpen: Math.round(o * 1e5) - lowI,
    deltaHigh: Math.round(h * 1e5) - lowI, deltaClose: Math.round(c * 1e5) - lowI, volume: v,
  };
}

// ---- the pretend server ---------------------------------------------------------------------

export class MockServer {
  /** kind 'sim' (made-up prices) or 'live' (OANDA prices, needs token). */
  constructor({ kind = 'sim', token = null } = {}) {
    this.kind = kind;
    this.live = kind === 'live';
    this.token = token;
    this.accountId = this.live ? 900002 : 900001;
    this.login = this.live ? 3150002 : 3150001;
    this.broker = this.live ? 'Live practice' : 'Practice';
    this.stateKey = this.live ? 'ql.livepractice' : 'ql.practice';
    this.sockets = new Set();
    this.subs = new Set();
    this.jitter = new Map();
    this.load();
    if (this.live) {
      this.feed = new OandaFeed(token);
      this.setSymbols([]);
      this.ready = this.feed.init().then(() => {
        this.setSymbols(this.feed.symbols);
        this.offFeed = this.feed.onPrices((changed) => this.onFeed(changed));
      });
      this.ready.catch(() => { this.failed = true; }); // reported to whoever connects; the next try starts afresh
    } else {
      this.setSymbols(simulatedSymbols());
      this.ready = Promise.resolve();
      this.timer = setInterval(() => this.tick(), 400);
    }
  }

  setSymbols(list) {
    this.symbols = list;
    this.byId = new Map(list.map((s) => [s.symbolId, s]));
    this.byOanda = new Map(list.map((s) => [s.oanda, s]));
    const names = ['USD'];
    for (const s of list) for (const a of [s.base, s.quote]) if (!names.includes(a)) names.push(a);
    this.assets = names.map((name, i) => ({ assetId: i + 1, name, displayName: name, digits: name === 'JPY' ? 0 : 2 }));
    this.assetId = Object.fromEntries(this.assets.map((a) => [a.name, a.assetId]));
  }

  destroy() {
    clearInterval(this.timer);
    this.feed?.stop();
    this.offFeed?.();
    for (const s of [...this.sockets]) s.close();
  }

  load() {
    const s = store.get(this.stateKey, null);
    this.state = s && s.v === 1 ? s : { v: 1, balance: START_BALANCE * 100, nextId: 1000, positions: [], orders: [], deals: [] };
  }

  save() {
    // keep the last 300 deals so the saved practice account stays small
    this.state.deals = this.state.deals.slice(-300);
    store.set(this.stateKey, this.state);
  }

  reset() {
    this.state = { v: 1, balance: START_BALANCE * 100, nextId: 1000, positions: [], orders: [], deals: [] };
    this.save();
  }

  nextId() { return ++this.state.nextId; }

  /** Spread in price units: live practice uses the raw-account table times the user's factor. */
  spread(sym) {
    if (!this.live) return sym.rawSpread;
    const f = Number(settings.v.live?.spreadFactor);
    return sym.rawSpread * (f > 0 ? f : 1);
  }

  mid(sym, t = Date.now() / 1000) {
    if (this.live) return this.feed.mid(sym);
    return simulatedMid(sym, t) * (1 + (this.jitter.get(sym.symbolId) || 0));
  }

  /** { bid, ask } around the mid, or null while there is no price. */
  quote(sym) {
    const mid = this.mid(sym);
    if (!(mid > 0)) return null;
    const half = this.spread(sym) / 2;
    const f = 10 ** sym.digits;
    const bid = Math.round((mid - half) * f) / f;
    let ask = Math.round((mid + half) * f) / f;
    if (ask <= bid) ask = bid + 1 / f;
    return { bid, ask };
  }

  tradeable(sym) {
    return !this.live || this.feed.tradeable(sym);
  }

  /** USD per unit of an asset, for P&L, margin and commission inside the simulator. */
  usdPer(asset, depth = 0) {
    if (asset === 'USD') return 1;
    if (!this.live) return usdValue(asset, Date.now() / 1000);
    for (const s of this.symbols) {
      if (s.base === asset && s.quote === 'USD') return this.mid(s) || 0;
      if (s.base === 'USD' && s.quote === asset) { const m = this.mid(s); return m ? 1 / m : 0; }
    }
    if (depth < 1) {
      const s = this.symbols.find((x) => x.base === asset);
      if (s) return (this.mid(s) || 0) * this.usdPer(s.quote, depth + 1);
    }
    return 0;
  }

  // the OANDA feed only polls while the app is connected to this server
  connect(socket) {
    this.sockets.add(socket);
    if (this.feed) this.feed.paused = false;
  }

  disconnect(socket) {
    this.sockets.delete(socket);
    if (this.feed && !this.sockets.size) this.feed.paused = true;
  }

  send(socket, payloadType, payload, clientMsgId) {
    const msg = JSON.stringify({ payloadType, payload, clientMsgId });
    setTimeout(() => socket._deliver(msg), 15 + Math.random() * 40);
  }

  broadcast(payloadType, payload) {
    for (const s of this.sockets) this.send(s, payloadType, payload);
  }

  error(socket, clientMsgId, errorCode, description) {
    this.send(socket, PT.OA_ERROR_RES, { ctidTraderAccountId: this.accountId, errorCode, description }, clientMsgId);
  }

  orderError(socket, clientMsgId, errorCode, description) {
    this.send(socket, PT.ORDER_ERROR_EVENT, { ctidTraderAccountId: this.accountId, errorCode, description }, clientMsgId);
  }

  handle(socket, raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    this.ready.then(
      () => this.dispatch(socket, msg),
      (e) => { if (msg.payloadType !== PT.HEARTBEAT) this.error(socket, msg.clientMsgId, 'PRICE_FEED', e.message); },
    );
  }

  dispatch(socket, { payloadType, payload = {}, clientMsgId }) {
    const reply = (pt, p) => this.send(socket, pt, { ctidTraderAccountId: this.accountId, ...p }, clientMsgId);
    switch (payloadType) {
      case PT.HEARTBEAT: return;
      case PT.VERSION_REQ: return this.send(socket, PT.VERSION_RES, { version: '102' }, clientMsgId);
      case PT.APP_AUTH_REQ: return this.send(socket, PT.APP_AUTH_RES, {}, clientMsgId);
      case PT.GET_ACCOUNTS_BY_TOKEN_REQ:
        return this.send(socket, PT.GET_ACCOUNTS_BY_TOKEN_RES, {
          accessToken: payload.accessToken, permissionScope: 1,
          ctidTraderAccount: [{ ctidTraderAccountId: this.accountId, isLive: false, traderLogin: this.login, brokerTitleShort: this.broker }],
        }, clientMsgId);
      case PT.REFRESH_TOKEN_REQ:
        return this.send(socket, PT.REFRESH_TOKEN_RES, { accessToken: 'practice', tokenType: 'bearer', expiresIn: 2628000, refreshToken: 'practice' }, clientMsgId);
      case PT.ACCOUNT_AUTH_REQ: return reply(PT.ACCOUNT_AUTH_RES, {});
      case PT.TRADER_REQ: return reply(PT.TRADER_RES, { trader: this.trader() });
      case PT.ASSET_LIST_REQ: return reply(PT.ASSET_LIST_RES, { asset: this.assets });
      case PT.SYMBOL_CATEGORY_REQ:
        return reply(PT.SYMBOL_CATEGORY_RES, { symbolCategory: CATEGORY_NAMES.map((name, i) => ({ id: i + 1, assetClassId: i + 1, name })) });
      case PT.SYMBOLS_LIST_REQ:
        return reply(PT.SYMBOLS_LIST_RES, { symbol: this.symbols.map((s) => this.light(s)) });
      case PT.SYMBOL_BY_ID_REQ:
        return reply(PT.SYMBOL_BY_ID_RES, { symbol: (payload.symbolId || []).map((id) => this.full(this.byId.get(Number(id)))).filter(Boolean) });
      case PT.SYMBOLS_FOR_CONVERSION_REQ:
        return reply(PT.SYMBOLS_FOR_CONVERSION_RES, { symbol: this.conversionChain(Number(payload.firstAssetId), Number(payload.lastAssetId)) });
      case PT.SUBSCRIBE_SPOTS_REQ: {
        const ids = (payload.symbolId || []).map(Number);
        reply(PT.SUBSCRIBE_SPOTS_RES, {});
        for (const id of ids) { this.subs.add(id); this.spot(id); }
        return;
      }
      case PT.UNSUBSCRIBE_SPOTS_REQ:
        for (const id of payload.symbolId || []) this.subs.delete(Number(id));
        return reply(PT.UNSUBSCRIBE_SPOTS_RES, {});
      case PT.GET_TRENDBARS_REQ:
        this.trendbars(payload).then(
          (trendbar) => reply(PT.GET_TRENDBARS_RES, { period: payload.period, symbolId: payload.symbolId, trendbar }),
          (e) => this.error(socket, clientMsgId, 'PRICE_FEED', e.message),
        );
        return;
      case PT.RECONCILE_REQ:
        return reply(PT.RECONCILE_RES, { position: this.state.positions.map((p) => this.withMargin(p)), order: this.state.orders });
      case PT.GET_POSITION_UNREALIZED_PNL_REQ:
        return reply(PT.GET_POSITION_UNREALIZED_PNL_RES, { moneyDigits: MONEY_DIGITS, positionUnrealizedPnL: this.state.positions.map((p) => this.pnl(p)).filter(Boolean) });
      case PT.DEAL_LIST_REQ: {
        const from = Number(payload.fromTimestamp) || 0, to = Number(payload.toTimestamp) || Date.now();
        return reply(PT.DEAL_LIST_RES, { deal: this.state.deals.filter((d) => d.executionTimestamp >= from && d.executionTimestamp <= to), hasMore: false });
      }
      case PT.NEW_ORDER_REQ: return this.newOrder(socket, payload, clientMsgId);
      case PT.AMEND_POSITION_SLTP_REQ: return this.amendPosition(socket, payload, clientMsgId);
      case PT.CLOSE_POSITION_REQ: return this.closeRequest(socket, payload, clientMsgId);
      case PT.CANCEL_ORDER_REQ: return this.cancelOrder(socket, payload, clientMsgId);
      case PT.AMEND_ORDER_REQ: return this.amendOrder(socket, payload, clientMsgId);
      default:
        return this.send(socket, PT.ERROR_RES, { errorCode: 'UNSUPPORTED_MESSAGE', description: `Practice mode doesn't support message ${payloadType}` }, clientMsgId);
    }
  }

  trader() {
    return {
      ctidTraderAccountId: this.accountId, balance: this.state.balance, depositAssetId: this.assetId.USD, leverageInCents: 50000,
      accountType: 'HEDGED', accessRights: 'FULL_ACCESS', traderLogin: this.login, brokerName: this.broker, moneyDigits: MONEY_DIGITS,
    };
  }

  light(s) {
    return {
      symbolId: s.symbolId, symbolName: s.name, enabled: true, baseAssetId: this.assetId[s.base], quoteAssetId: this.assetId[s.quote],
      symbolCategoryId: CATEGORY_NAMES.indexOf(s.category) + 1, description: s.name, sortingNumber: s.symbolId,
    };
  }

  /** [type, rate] of the commission: live practice charges the user's raw-account commission. */
  commissionRule(s) {
    if (!this.live) return s.commission;
    const c = Number(settings.v.live?.commission) || 0;
    return s.commissionable && c > 0 ? [CommissionType.USD_PER_LOT, Math.round(c * 1e8)] : null;
  }

  full(s) {
    if (!s) return null;
    const out = {
      symbolId: s.symbolId, digits: s.digits, pipPosition: s.pipPosition, lotSize: s.lotSize, minVolume: s.minVolume,
      stepVolume: s.stepVolume, maxVolume: s.maxVolume, enableShortSelling: true, schedule: [], scheduleTimeZone: 'UTC',
      slDistance: 0, tpDistance: 0, distanceSetIn: 'SYMBOL_DISTANCE_IN_POINTS', tradingMode: 'ENABLED',
      swapLong: -0.5, swapShort: -0.3,
    };
    const rule = this.commissionRule(s);
    if (rule) { out.commissionType = rule[0]; out.preciseTradingCommissionRate = rule[1]; }
    return out;
  }

  /** Tells connected apps to fetch the symbols again (commission changed in settings). */
  symbolsChanged() {
    this.broadcast(PT.SYMBOL_CHANGED_EVENT, { ctidTraderAccountId: this.accountId, symbolId: this.symbols.map((s) => s.symbolId) });
  }

  conversionChain(first, last) {
    const name = (id) => this.assets.find((a) => a.assetId === id)?.name;
    const a = name(first), b = name(last);
    if (!a || !b || a === b) return [];
    const direct = this.symbols.find((s) => (s.base === a && s.quote === b) || (s.base === b && s.quote === a));
    if (direct) return [this.light(direct)];
    const viaUsd = (x) => this.symbols.find((s) => (s.base === x && s.quote === 'USD') || (s.base === 'USD' && s.quote === x));
    const one = viaUsd(a), two = viaUsd(b);
    return one && two ? [this.light(one), this.light(two)] : [];
  }

  async trendbars({ symbolId, period, fromTimestamp, toTimestamp, count }) {
    const sym = this.byId.get(Number(symbolId));
    const secs = SECS[Number(period)];
    if (!sym || !secs) return [];
    const now = Date.now() / 1000;
    const to = Math.min(now, (Number(toTimestamp) || now * 1000) / 1000);
    const from = (Number(fromTimestamp) || 0) / 1000;
    const half = this.spread(sym) / 2;
    const f = 10 ** sym.digits;
    const bid = (p) => Math.round((p - half) * f) / f; // bars are bid prices, as in cTrader and MT5
    if (this.live) {
      const mids = await this.feed.candles(sym, Number(period), Number(count) || 500, to);
      const q = this.quote(sym);
      const bars = mids.filter((b) => b.t >= from - secs && b.t <= to);
      return bars.map((b, i) => {
        let c = bid(b.c);
        if (i === bars.length - 1 && q && b.t + secs > now) c = q.bid; // the forming bar ends at the current bid
        return encodeBar(b.t, bid(b.o), Math.max(bid(b.h), c), Math.min(bid(b.l), c), c, b.v);
      });
    }
    let first = Math.floor(from / secs) * secs;
    const lastStart = Math.floor(to / secs) * secs;
    if (count) first = Math.max(first, lastStart - (Number(count) - 1) * secs);
    first = Math.max(first, lastStart - 5000 * secs);
    const samples = Math.min(60, Math.max(4, secs / 60));
    const out = [];
    for (let t = first; t <= lastStart; t += secs) {
      const end = Math.min(t + secs, now);
      let o = 0, h = -Infinity, l = Infinity, c = 0;
      for (let k = 0; k <= samples; k++) {
        const p = bid(simulatedMid(sym, t + ((end - t) * k) / samples));
        if (k === 0) o = p;
        if (p > h) h = p;
        if (p < l) l = p;
        c = p;
      }
      if (t === lastStart) c = this.quote(sym).bid;
      out.push(encodeBar(t, o, Math.max(h, c), Math.min(l, c), c, 100 + Math.floor(Math.random() * 50)));
    }
    return out;
  }

  spot(id) {
    const sym = this.byId.get(id);
    if (!sym) return;
    const q = this.quote(sym);
    if (!q) return;
    this.broadcast(PT.SPOT_EVENT, { ctidTraderAccountId: this.accountId, symbolId: id, bid: Math.round(q.bid * 1e5), ask: Math.round(q.ask * 1e5), timestamp: Date.now() });
  }

  tick() {
    if (!this.sockets.size) return;
    for (const id of this.subs) {
      if (Math.random() < 0.55) continue;
      // a little tick noise on top of the smooth path
      const prev = this.jitter.get(id) || 0;
      this.jitter.set(id, prev * 0.8 + (Math.random() - 0.5) * 0.00004);
      this.spot(id);
    }
    this.checkTriggers();
  }

  /** Live practice: new OANDA prices arrived (names of the instruments whose mid changed). */
  onFeed(changed) {
    if (!this.sockets.size) return;
    for (const name of changed) {
      const sym = this.byOanda.get(name);
      if (sym && this.subs.has(sym.symbolId)) this.spot(sym.symbolId);
    }
    this.checkTriggers();
  }

  // ---- trading ----

  units(sym, volume) { return volume / 100; }

  /** One-way commission in USD (= the deposit currency) for `volume`. */
  oneWayCommission(sym, volume) {
    const rule = this.commissionRule(sym);
    if (!rule) return 0;
    const units = this.units(sym, volume);
    if (rule[0] === CommissionType.USD_PER_LOT) return (rule[1] / 1e8) * (volume / sym.lotSize);
    return (rule[1] / 1e8) * (units * this.usdPer(sym.base)) / 1e6;
  }

  withMargin(p) {
    const sym = this.byId.get(p.tradeData.symbolId);
    const usedMargin = sym ? Math.round((this.units(sym, p.tradeData.volume) * this.usdPer(sym.base)) / 500 * 100) : 0;
    return { ...p, usedMargin, moneyDigits: MONEY_DIGITS };
  }

  pnl(p) {
    const sym = this.byId.get(p.tradeData.symbolId);
    const q = sym && this.quote(sym);
    if (!q) return null;
    const buy = p.tradeData.tradeSide === TradeSide.BUY;
    const exit = buy ? q.bid : q.ask;
    const gross = (buy ? exit - p.price : p.price - exit) * this.units(sym, p.tradeData.volume) * this.usdPer(sym.quote);
    const gross100 = Math.round(gross * 100);
    return { positionId: p.positionId, grossUnrealizedPnL: gross100, netUnrealizedPnL: gross100 + (p.commission || 0) + (p.swap || 0) };
  }

  exec(executionType, extra, socket, clientMsgId) {
    const payload = { ctidTraderAccountId: this.accountId, executionType, ...extra };
    if (socket) this.send(socket, PT.EXECUTION_EVENT, payload, clientMsgId);
    for (const s of this.sockets) if (s !== socket) this.send(s, PT.EXECUTION_EVENT, payload);
  }

  /** Common checks before trading a symbol; returns an error [code, text] or null. */
  cannotTrade(sym) {
    if (!sym) return ['SYMBOL_NOT_FOUND', 'Unknown symbol'];
    if (!this.tradeable(sym)) return ['MARKET_CLOSED', `${sym.name} is closed right now (no live prices)`];
    if (!this.quote(sym)) return ['NO_QUOTES', 'No price yet'];
    return null;
  }

  newOrder(socket, r, clientMsgId) {
    const sym = this.byId.get(Number(r.symbolId));
    const why = this.cannotTrade(sym);
    if (why) return this.orderError(socket, clientMsgId, ...why);
    const volume = Number(r.volume);
    if (!(volume >= sym.minVolume) || volume % sym.stepVolume !== 0 || volume > sym.maxVolume) {
      return this.orderError(socket, clientMsgId, 'TRADING_BAD_VOLUME', 'Volume not allowed');
    }
    const side = Number(r.tradeSide);
    const type = Number(r.orderType);
    const q = this.quote(sym);
    const now = Date.now();
    const tradeData = { symbolId: sym.symbolId, volume, tradeSide: side, openTimestamp: now, label: r.label || '', comment: r.comment || '' };
    const orderId = this.nextId();
    if (type === OrderType.MARKET) {
      const price = side === TradeSide.BUY ? q.ask : q.bid;
      const f = 10 ** sym.digits;
      const rel = (v) => (v ? Number(v) / 1e5 : null);
      const sl = rel(r.relativeStopLoss), tp = rel(r.relativeTakeProfit);
      const stopLoss = sl != null ? Math.round((side === TradeSide.BUY ? price - sl : price + sl) * f) / f : undefined;
      const takeProfit = tp != null ? Math.round((side === TradeSide.BUY ? price + tp : price - tp) * f) / f : undefined;
      const order = { orderId, tradeData, orderType: OrderType.MARKET, orderStatus: OrderStatus.ACCEPTED, timeInForce: 3 };
      this.exec(ExecutionType.ORDER_ACCEPTED, { order }, socket, clientMsgId);
      setTimeout(() => {
        // filled at the price of the moment, like a real market order (stop / target keep their distance)
        const q2 = this.quote(sym) || q;
        const fill = side === TradeSide.BUY ? q2.ask : q2.bid;
        const shift = fill - price;
        this.fill(socket, clientMsgId, sym, order, fill,
          stopLoss != null ? Math.round((stopLoss + shift) * f) / f : undefined,
          takeProfit != null ? Math.round((takeProfit + shift) * f) / f : undefined);
      }, 120);
      return;
    }
    if (type !== OrderType.LIMIT && type !== OrderType.STOP) return this.orderError(socket, clientMsgId, 'INVALID_REQUEST', 'Practice mode supports market, limit and stop orders');
    const price = Number(type === OrderType.LIMIT ? r.limitPrice : r.stopPrice);
    const buy = side === TradeSide.BUY;
    const wrongSide = type === OrderType.LIMIT ? (buy ? price >= q.ask : price <= q.bid) : (buy ? price <= q.ask : price >= q.bid);
    if (!(price > 0) || wrongSide) return this.orderError(socket, clientMsgId, 'TRADING_BAD_PRICES', 'The entry price is on the wrong side of the market for this order type');
    const order = {
      orderId, tradeData, orderType: type, orderStatus: OrderStatus.ACCEPTED, timeInForce: 2, positionId: this.nextId(),
      ...(type === OrderType.LIMIT ? { limitPrice: price } : { stopPrice: price }),
      ...(r.stopLoss ? { stopLoss: Number(r.stopLoss) } : {}), ...(r.takeProfit ? { takeProfit: Number(r.takeProfit) } : {}),
      utcLastUpdateTimestamp: now,
    };
    this.state.orders.push(order);
    this.save();
    this.exec(ExecutionType.ORDER_ACCEPTED, { order }, socket, clientMsgId);
  }

  fill(socket, clientMsgId, sym, order, price, stopLoss, takeProfit) {
    const volume = order.tradeData.volume;
    const commission = -Math.round(this.oneWayCommission(sym, volume) * 100);
    const position = {
      positionId: order.positionId || this.nextId(), tradeData: { ...order.tradeData, openTimestamp: Date.now() },
      positionStatus: PositionStatus.OPEN, swap: 0, price, commission, moneyDigits: MONEY_DIGITS,
      ...(stopLoss ? { stopLoss } : {}), ...(takeProfit ? { takeProfit } : {}), utcLastUpdateTimestamp: Date.now(),
    };
    this.state.positions.push(position);
    const deal = {
      dealId: this.nextId(), orderId: order.orderId, positionId: position.positionId, volume, filledVolume: volume, symbolId: sym.symbolId,
      createTimestamp: Date.now(), executionTimestamp: Date.now(), executionPrice: price, tradeSide: order.tradeData.tradeSide,
      dealStatus: 2, commission, moneyDigits: MONEY_DIGITS,
    };
    this.state.deals.push(deal);
    this.save();
    const filled = { ...order, orderStatus: OrderStatus.FILLED, executionPrice: price, executedVolume: volume, positionId: position.positionId };
    this.exec(ExecutionType.ORDER_FILLED, { order: filled, position: this.withMargin(position), deal }, socket, clientMsgId);
  }

  amendPosition(socket, r, clientMsgId) {
    const p = this.state.positions.find((x) => x.positionId === Number(r.positionId));
    if (!p) return this.orderError(socket, clientMsgId, 'POSITION_NOT_FOUND', 'Position not found');
    const sym = this.byId.get(p.tradeData.symbolId);
    const q = sym && this.quote(sym);
    if (!q) return this.orderError(socket, clientMsgId, 'NO_QUOTES', 'No price yet');
    const buy = p.tradeData.tradeSide === TradeSide.BUY;
    const sl = r.stopLoss ? Number(r.stopLoss) : null, tp = r.takeProfit ? Number(r.takeProfit) : null;
    if (sl != null && (buy ? sl >= q.bid : sl <= q.ask)) return this.orderError(socket, clientMsgId, 'TRADING_BAD_STOPS', 'Stop loss is on the wrong side of the market');
    if (tp != null && (buy ? tp <= q.bid : tp >= q.ask)) return this.orderError(socket, clientMsgId, 'TRADING_BAD_STOPS', 'Take profit is on the wrong side of the market');
    if (sl != null) p.stopLoss = sl; else delete p.stopLoss;
    if (tp != null) p.takeProfit = tp; else delete p.takeProfit;
    p.utcLastUpdateTimestamp = Date.now();
    this.save();
    this.exec(ExecutionType.ORDER_REPLACED, { position: this.withMargin(p) }, socket, clientMsgId);
  }

  closeRequest(socket, r, clientMsgId) {
    const p = this.state.positions.find((x) => x.positionId === Number(r.positionId));
    if (!p) return this.orderError(socket, clientMsgId, 'POSITION_NOT_FOUND', 'Position not found');
    const sym = this.byId.get(p.tradeData.symbolId);
    const why = this.cannotTrade(sym);
    if (why) return this.orderError(socket, clientMsgId, ...why);
    const volume = Math.min(Number(r.volume), p.tradeData.volume);
    if (!(volume > 0) || volume % sym.stepVolume !== 0) return this.orderError(socket, clientMsgId, 'TRADING_BAD_VOLUME', 'Volume not allowed');
    this.close(p, volume, socket, clientMsgId, false);
  }

  close(p, volume, socket, clientMsgId, serverEvent) {
    const sym = this.byId.get(p.tradeData.symbolId);
    const q = this.quote(sym);
    const buy = p.tradeData.tradeSide === TradeSide.BUY;
    const exit = buy ? q.bid : q.ask;
    const share = volume / p.tradeData.volume;
    const gross = Math.round((buy ? exit - p.price : p.price - exit) * this.units(sym, volume) * this.usdPer(sym.quote) * 100);
    const openComm = Math.round((p.commission || 0) * share);
    const closeComm = -Math.round(this.oneWayCommission(sym, volume) * 100);
    const commission = openComm + closeComm;
    const swap = Math.round((p.swap || 0) * share);
    this.state.balance += gross + commission + swap;
    const orderId = this.nextId();
    const deal = {
      dealId: this.nextId(), orderId, positionId: p.positionId, volume, filledVolume: volume, symbolId: sym.symbolId,
      createTimestamp: Date.now(), executionTimestamp: Date.now(), executionPrice: exit, tradeSide: buy ? TradeSide.SELL : TradeSide.BUY,
      dealStatus: 2, commission: closeComm, moneyDigits: MONEY_DIGITS,
      closePositionDetail: { entryPrice: p.price, grossProfit: gross, swap, commission, balance: this.state.balance, closedVolume: volume, moneyDigits: MONEY_DIGITS },
    };
    this.state.deals.push(deal);
    p.tradeData.volume -= volume;
    p.commission = (p.commission || 0) - openComm;
    p.swap = (p.swap || 0) - swap;
    if (p.tradeData.volume <= 0) {
      p.positionStatus = PositionStatus.CLOSED;
      this.state.positions = this.state.positions.filter((x) => x !== p);
    }
    this.save();
    const order = { orderId, tradeData: { ...p.tradeData, volume, tradeSide: deal.tradeSide }, orderType: OrderType.MARKET, orderStatus: OrderStatus.FILLED, closingOrder: true, positionId: p.positionId, executionPrice: exit };
    this.exec(ExecutionType.ORDER_FILLED, { order, position: this.withMargin(p), deal, isServerEvent: serverEvent }, socket, clientMsgId);
  }

  cancelOrder(socket, r, clientMsgId) {
    const o = this.state.orders.find((x) => x.orderId === Number(r.orderId));
    if (!o) return this.orderError(socket, clientMsgId, 'ORDER_NOT_FOUND', 'Order not found');
    this.state.orders = this.state.orders.filter((x) => x !== o);
    this.save();
    this.exec(ExecutionType.ORDER_CANCELLED, { order: { ...o, orderStatus: OrderStatus.CANCELLED } }, socket, clientMsgId);
  }

  amendOrder(socket, r, clientMsgId) {
    const o = this.state.orders.find((x) => x.orderId === Number(r.orderId));
    if (!o) return this.orderError(socket, clientMsgId, 'ORDER_NOT_FOUND', 'Order not found');
    if (r.volume) o.tradeData.volume = Number(r.volume);
    if (r.limitPrice && o.orderType === OrderType.LIMIT) o.limitPrice = Number(r.limitPrice);
    if (r.stopPrice && o.orderType === OrderType.STOP) o.stopPrice = Number(r.stopPrice);
    if ('stopLoss' in r) { if (r.stopLoss) o.stopLoss = Number(r.stopLoss); else delete o.stopLoss; }
    if ('takeProfit' in r) { if (r.takeProfit) o.takeProfit = Number(r.takeProfit); else delete o.takeProfit; }
    o.utcLastUpdateTimestamp = Date.now();
    this.save();
    this.exec(ExecutionType.ORDER_REPLACED, { order: o }, socket, clientMsgId);
  }

  checkTriggers() {
    for (const o of [...this.state.orders]) {
      const sym = this.byId.get(o.tradeData.symbolId);
      const q = sym && this.tradeable(sym) && this.quote(sym);
      if (!q) continue;
      const buy = o.tradeData.tradeSide === TradeSide.BUY;
      const lim = o.orderType === OrderType.LIMIT;
      const px = lim ? o.limitPrice : o.stopPrice;
      const hit = lim ? (buy ? q.ask <= px : q.bid >= px) : (buy ? q.ask >= px : q.bid <= px);
      if (!hit) continue;
      this.state.orders = this.state.orders.filter((x) => x !== o);
      this.fill(null, null, sym, o, lim ? px : buy ? q.ask : q.bid, o.stopLoss, o.takeProfit);
    }
    for (const p of [...this.state.positions]) {
      const sym = this.byId.get(p.tradeData.symbolId);
      const q = sym && this.tradeable(sym) && this.quote(sym);
      if (!q) continue;
      const buy = p.tradeData.tradeSide === TradeSide.BUY;
      const px = buy ? q.bid : q.ask;
      const slHit = p.stopLoss && (buy ? px <= p.stopLoss : px >= p.stopLoss);
      const tpHit = p.takeProfit && (buy ? px >= p.takeProfit : px <= p.takeProfit);
      if (slHit || tpHit) this.close(p, p.tradeData.volume, null, null, true);
    }
  }
}

const servers = { sim: null, live: null };

/** The made-up-prices practice server. */
export function practiceServer() {
  if (!servers.sim) servers.sim = new MockServer({ kind: 'sim' });
  return servers.sim;
}

/** The live-prices practice server for an OANDA token (a new token starts a new feed). */
export function livePracticeServer(token) {
  if (!servers.live || servers.live.token !== token || servers.live.failed) {
    servers.live?.destroy();
    servers.live = new MockServer({ kind: 'live', token });
  }
  return servers.live;
}

export function currentPracticeServer(mode) {
  return mode === 'live' ? servers.live : servers.sim;
}

/** Looks like a WebSocket to CTraderClient, but talks to a practice server. */
export class MockSocket {
  constructor(server = practiceServer()) {
    this.readyState = 0;
    this.server = server;
    setTimeout(() => {
      this.readyState = 1;
      this.server.connect(this);
      this.onopen?.();
    }, 60);
  }

  send(data) {
    if (this.readyState !== 1) return;
    this.server.handle(this, data);
  }

  _deliver(data) {
    if (this.readyState === 1) this.onmessage?.({ data });
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.server.disconnect(this);
    setTimeout(() => this.onclose?.({ code: 1000, reason: 'closed' }), 0);
  }
}
