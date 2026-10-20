// Everything the screens need from cTrader: log-in, the demo account, symbols, live prices,
// candles, positions / orders and trading. The same code runs against the real Open API and
// against the practice simulator (mock.js).

import { Emitter, roundTo, sleep, store, plainSymbol } from './util.js';
import { CTraderClient } from '../ctrader/client.js';
import { MockSocket, practiceServer, livePracticeServer } from '../ctrader/mock.js';
import {
  HOSTS, PT, ApiError, TradeSide, OrderType, ExecutionType, PositionStatus, TimeInForce,
} from '../ctrader/protocol.js';
import { decodeTrendbar, aggregateBars } from './bars.js';
import { TF, DAY } from './time.js';

const AUTH_KEY = 'ql.auth';
const ACCOUNT_KEY = 'ql.account';
const REFRESH_BEFORE_SEC = 5 * DAY;

// widest history window asked for in one request (halved when cTrader says it's too wide)
const MAX_SPAN_SEC = {
  M1: 5 * DAY, M2: 10 * DAY, M4: 20 * DAY, M5: 30 * DAY, M10: 40 * DAY, M15: 60 * DAY, M30: 120 * DAY, H1: 200 * DAY, D1N: 5 * 365 * DAY,
};

export function loadAuth() {
  return store.get(AUTH_KEY, {});
}

export function saveAuth(auth) {
  store.set(AUTH_KEY, auth);
}

/** Money from the protocol: integers scaled by 10^moneyDigits. */
const money = (v, digits) => (Number(v) || 0) / 10 ** (digits ?? 2);

export class Session extends Emitter {
  constructor() {
    super();
    this.mode = null; // 'api' | 'practice' (made-up prices) | 'live' (practice with live prices)
    this.client = null;
    this.status = 'idle';
    this.statusText = '';
    this.auth = {};
    this.accounts = [];
    this.account = null;
    this.trader = null;
    this.assets = new Map();
    this.assetByName = new Map();
    this.categories = new Map();
    this.symbols = new Map();
    this.byPlain = new Map();
    this.quotes = new Map();
    this.positions = new Map();
    this.orders = new Map();
    this.pnl = new Map();
    this.watchers = new Map(); // owner -> Set(symbolId)
    this.subscribed = new Set();
    this.subTimer = null;
    this.conversions = new Map(); // "from>to" -> chain [{ symbolId, invert }]
    this.skewMs = 0;
    this.pnlTimer = null;
    this.reconnecting = false;
    this.stopped = true;
  }

  get ready() { return this.status === 'ready'; }
  get accountId() { return this.account?.ctidTraderAccountId; }
  /** Either practice mode: trades are simulated inside the app. */
  get practice() { return this.mode === 'practice' || this.mode === 'live'; }

  /** Server time in ms (spot timestamps keep the phone's clock honest). */
  now() { return Date.now() + this.skewMs; }

  setStatus(status, text = '') {
    this.status = status;
    this.statusText = text;
    this.emit('status', { status, text });
  }

  req(payloadType, payload, opts) {
    if (!this.client) return Promise.reject(new ApiError('DISCONNECTED', 'Not connected'));
    return this.client.request(payloadType, payload, opts);
  }

  acctReq(payloadType, payload = {}, opts) {
    return this.req(payloadType, { ctidTraderAccountId: this.accountId, ...payload }, opts);
  }

  // ---- connecting -----------------------------------------------------------------------

  /**
   * mode 'api' needs auth { clientId, clientSecret, accessToken, refreshToken, expiresAt };
   * 'live' needs { oandaToken } for the price feed; 'practice' needs nothing.
   */
  async start(mode, auth = {}) {
    this.stop();
    this.stopped = false;
    this.mode = mode;
    this.auth = { ...auth };
    const socketFactory = mode === 'practice' ? () => new MockSocket(practiceServer())
      : mode === 'live' ? () => new MockSocket(livePracticeServer(auth.oandaToken))
        : (u) => new WebSocket(u);
    this.client = new CTraderClient({ url: HOSTS.demo, socketFactory });
    this.client.on('message', (m) => this.onMessage(m));
    this.client.on('close', () => this.onClosed());
    this.setStatus('connecting', 'Connecting to cTrader…');
    try {
      await this.connectAndAuth(true);
      this.setStatus('ready');
      this.emit('ready');
    } catch (e) {
      this.setStatus('error', e.message);
      throw e;
    }
  }

  stop() {
    this.stopped = true;
    clearInterval(this.pnlTimer);
    this.pnlTimer = null;
    clearTimeout(this.subTimer);
    if (this.client) this.client.close();
    this.client = null;
    this.subscribed.clear();
    this.status = 'idle';
  }

  async connectAndAuth(first) {
    await this.client.connect();
    const clientId = this.practice ? 'practice' : this.auth.clientId;
    const clientSecret = this.practice ? 'practice' : this.auth.clientSecret;
    await this.req(PT.APP_AUTH_REQ, { clientId, clientSecret });

    if (!this.practice) await this.refreshTokenIfDue();
    const token = this.practice ? 'practice' : this.auth.accessToken;
    if (!token) throw new ApiError('NO_TOKEN', 'Log in with your cTrader ID first');

    const list = await this.req(PT.GET_ACCOUNTS_BY_TOKEN_REQ, { accessToken: token });
    this.accounts = (list.payload.ctidTraderAccount || []).map((a) => ({ ...a, isLive: !!a.isLive }));
    const demos = this.accounts.filter((a) => !a.isLive);
    if (!demos.length) {
      throw new ApiError('NO_DEMO', this.accounts.length
        ? 'Only live accounts were shared with the app. It works with demo accounts only - log in again and tick a demo account.'
        : 'No trading accounts were shared with the app. Log in again and tick your demo account.');
    }
    const savedId = store.get(ACCOUNT_KEY, {})[this.mode];
    if (first || !this.account) this.account = demos.find((a) => a.ctidTraderAccountId === savedId) || demos[0];

    try {
      await this.req(PT.ACCOUNT_AUTH_REQ, { ctidTraderAccountId: this.accountId, accessToken: token });
    } catch (e) {
      if (!this.practice && (e.code === 'CH_ACCESS_TOKEN_INVALID' || e.code === 'OA_AUTH_TOKEN_EXPIRED')) {
        await this.refreshToken();
        await this.req(PT.ACCOUNT_AUTH_REQ, { ctidTraderAccountId: this.accountId, accessToken: this.auth.accessToken });
      } else {
        throw e;
      }
    }
    await this.loadAccount(first);
  }

  async refreshTokenIfDue() {
    const left = (this.auth.expiresAt || 0) - Date.now() / 1000;
    if (this.auth.refreshToken && left < REFRESH_BEFORE_SEC) await this.refreshToken();
  }

  async refreshToken() {
    if (!this.auth.refreshToken) throw new ApiError('NO_TOKEN', 'Log in with your cTrader ID again');
    const r = await this.req(PT.REFRESH_TOKEN_REQ, { refreshToken: this.auth.refreshToken });
    this.auth = {
      ...this.auth, accessToken: r.payload.accessToken, refreshToken: r.payload.refreshToken,
      expiresAt: Math.floor(Date.now() / 1000) + Number(r.payload.expiresIn || 2628000),
    };
    saveAuth(this.auth);
  }

  async loadAccount(first) {
    const [trader, assets, cats, syms, rec] = await Promise.all([
      this.acctReq(PT.TRADER_REQ),
      first || !this.assets.size ? this.acctReq(PT.ASSET_LIST_REQ) : null,
      first || !this.categories.size ? this.acctReq(PT.SYMBOL_CATEGORY_REQ).catch(() => null) : null,
      first || !this.symbols.size ? this.acctReq(PT.SYMBOLS_LIST_REQ) : null,
      this.acctReq(PT.RECONCILE_REQ),
    ]);
    if (assets) {
      this.assets.clear();
      this.assetByName.clear();
      for (const a of assets.payload.asset || []) {
        this.assets.set(a.assetId, a);
        this.assetByName.set(String(a.name).toUpperCase(), a);
      }
    }
    if (cats) {
      this.categories.clear();
      for (const c of cats.payload.symbolCategory || []) this.categories.set(c.id, c.name);
    }
    if (syms) {
      this.symbols.clear();
      this.byPlain.clear();
      for (const s of syms.payload.symbol || []) {
        if (s.enabled === false) continue;
        const sym = {
          id: s.symbolId, name: s.symbolName, plain: plainSymbol(s.symbolName), description: s.description || '',
          baseAssetId: s.baseAssetId, quoteAssetId: s.quoteAssetId,
          base: String(this.assets.get(s.baseAssetId)?.name || '').toUpperCase(),
          quote: String(this.assets.get(s.quoteAssetId)?.name || '').toUpperCase(),
          category: this.categories.get(s.symbolCategoryId) || '', sort: s.sortingNumber ?? 1e9, details: null,
        };
        this.symbols.set(sym.id, sym);
        if (!this.byPlain.has(sym.plain)) this.byPlain.set(sym.plain, sym);
      }
    }
    this.setTrader(trader.payload.trader);
    this.positions.clear();
    this.orders.clear();
    for (const p of rec.payload.position || []) this.positions.set(p.positionId, p);
    for (const o of rec.payload.order || []) this.orders.set(o.orderId, o);
    this.emit('positions');
    this.emit('account');
    // spots are per session: subscribe again after a reconnect
    this.subscribed.clear();
    this.flushSubscriptions();
    this.startPnl();
    // details for open trades' symbols, so their prices are rounded right
    await this.details([...new Set([...this.positions.values(), ...this.orders.values()].map((x) => x.tradeData.symbolId))]);
  }

  setTrader(t) {
    if (!t) return;
    const asset = this.assets.get(t.depositAssetId);
    this.trader = {
      ...t,
      balanceValue: money(t.balance, t.moneyDigits),
      depositCcy: String(asset?.name || '').toUpperCase(),
      depositDigits: asset?.digits ?? 2,
      leverage: t.leverageInCents ? t.leverageInCents / 100 : null,
    };
    this.emit('trader');
  }

  async switchAccount(ctidTraderAccountId) {
    const acc = this.accounts.find((a) => a.ctidTraderAccountId === ctidTraderAccountId && !a.isLive);
    if (!acc) return;
    const saved = store.get(ACCOUNT_KEY, {});
    saved[this.mode] = ctidTraderAccountId;
    store.set(ACCOUNT_KEY, saved);
    this.account = acc;
    await this.start(this.mode, this.auth);
  }

  onClosed() {
    if (this.stopped || this.reconnecting) return;
    this.reconnect();
  }

  async reconnect() {
    if (this.reconnecting || this.stopped) return;
    this.reconnecting = true;
    clearInterval(this.pnlTimer);
    for (let attempt = 0; !this.stopped; attempt++) {
      this.setStatus('reconnecting', 'Reconnecting…');
      try {
        await this.connectAndAuth(false);
        this.reconnecting = false;
        this.setStatus('ready');
        this.emit('resynced');
        return;
      } catch (e) {
        if (e.code === 'NO_TOKEN' || e.code === 'CH_ACCESS_TOKEN_INVALID' || e.code === 'NO_DEMO' || e.code === 'CH_CLIENT_AUTH_FAILURE') {
          this.reconnecting = false;
          this.setStatus('error', e.message);
          this.emit('needLogin', e);
          return;
        }
        await sleep([1000, 2000, 4000, 8000, 15000][Math.min(attempt, 4)]);
      }
    }
    this.reconnecting = false;
  }

  /** After the app was in the background: make sure the line is alive, then let screens reload. */
  async checkHealth() {
    if (this.stopped || !this.client) return;
    if (!this.client.connected) { this.reconnect(); return; }
    try {
      await this.req(PT.VERSION_REQ, {}, { timeout: 5000 });
      this.emit('resynced');
    } catch {
      this.client.close();
      this.reconnect();
    }
  }

  // ---- incoming events ------------------------------------------------------------------

  onMessage({ payloadType, payload }) {
    switch (payloadType) {
      case PT.SPOT_EVENT: return this.onSpot(payload);
      case PT.EXECUTION_EVENT: return this.onExecution(payload);
      case PT.TRADER_UPDATE_EVENT: return this.setTrader(payload.trader);
      case PT.ORDER_ERROR_EVENT: return this.emit('orderError', payload);
      case PT.TRAILING_SL_CHANGED_EVENT: {
        const p = this.positions.get(payload.positionId);
        if (p) { p.stopLoss = payload.stopPrice; this.emit('positions'); }
        return;
      }
      case PT.SYMBOL_CHANGED_EVENT: {
        // fetch the changed symbols again at once: screens read details synchronously
        const ids = (payload.symbolId || []).filter((id) => this.symbols.get(id)?.details);
        for (const id of ids) this.symbols.get(id).details = null;
        this.details(ids).then(() => this.emit('symbols')).catch(() => {});
        return;
      }
      case PT.ACCOUNTS_TOKEN_INVALIDATED_EVENT:
      case PT.ACCOUNT_DISCONNECT_EVENT:
      case PT.CLIENT_DISCONNECT_EVENT:
        this.client?.close();
        return this.reconnect();
      default:
    }
  }

  onSpot(p) {
    const sym = this.symbols.get(p.symbolId);
    if (!sym) return;
    const digits = sym.details?.digits ?? 5;
    const q = this.quotes.get(p.symbolId) || { bid: NaN, ask: NaN, t: 0 };
    if (p.bid) q.bid = roundTo(p.bid / 1e5, digits);
    if (p.ask) q.ask = roundTo(p.ask / 1e5, digits);
    if (p.timestamp) {
      const skew = Number(p.timestamp) - Date.now();
      this.skewMs = this.skewMs ? this.skewMs * 0.9 + skew * 0.1 : skew;
    }
    q.t = this.now();
    if (p.sessionClose) q.sessionClose = p.sessionClose / 1e5;
    this.quotes.set(p.symbolId, q);
    this.emit('quote', { symbolId: p.symbolId, ...q });
  }

  onExecution(e) {
    const { executionType: type, position, order, deal } = e;
    if (position) {
      if (position.positionStatus === PositionStatus.OPEN) this.positions.set(position.positionId, position);
      else if (position.positionStatus === PositionStatus.CLOSED) { this.positions.delete(position.positionId); this.pnl.delete(position.positionId); }
    }
    if (order) {
      const pending = order.orderType === OrderType.LIMIT || order.orderType === OrderType.STOP || order.orderType === OrderType.STOP_LIMIT;
      if (pending && (type === ExecutionType.ORDER_ACCEPTED || type === ExecutionType.ORDER_REPLACED)) this.orders.set(order.orderId, order);
      if (type === ExecutionType.ORDER_FILLED || type === ExecutionType.ORDER_CANCELLED || type === ExecutionType.ORDER_EXPIRED || type === ExecutionType.ORDER_REJECTED) {
        this.orders.delete(order.orderId);
      }
    }
    const cpd = deal?.closePositionDetail;
    if (cpd && this.trader) {
      this.trader.balance = cpd.balance;
      this.trader.balanceValue = money(cpd.balance, cpd.moneyDigits ?? this.trader.moneyDigits);
      this.emit('trader');
    }
    if (type === ExecutionType.DEPOSIT_WITHDRAW && e.depositWithdraw && this.trader) {
      this.trader.balanceValue = money(e.depositWithdraw.balance, e.depositWithdraw.moneyDigits ?? this.trader.moneyDigits);
      this.emit('trader');
    }
    this.emit('positions');
    this.emit('execution', e);
    if (position || deal) this.pollPnl();
  }

  // ---- symbols ----------------------------------------------------------------------------

  /** Full symbol details (digits, lot size, volumes, commission, schedule), cached. */
  async details(ids) {
    const missing = ids.filter((id) => this.symbols.get(id) && !this.symbols.get(id).details);
    for (let i = 0; i < missing.length; i += 50) {
      const r = await this.acctReq(PT.SYMBOL_BY_ID_REQ, { symbolId: missing.slice(i, i + 50) });
      for (const d of r.payload.symbol || []) {
        const s = this.symbols.get(d.symbolId);
        if (s) s.details = d;
      }
    }
    return ids.map((id) => this.symbols.get(id)?.details).filter(Boolean);
  }

  /** The broker's symbol for a 6-letter pair: by name first, else by its base / quote assets. */
  findPair(name) {
    const plain = plainSymbol(name);
    const direct = this.byPlain.get(plain);
    if (direct) return direct;
    const base = plain.slice(0, 3), quote = plain.slice(3, 6);
    let best = null;
    for (const s of this.symbols.values()) {
      if (s.base === base && s.quote === quote && (!best || s.plain.length < best.plain.length)) best = s;
    }
    return best;
  }

  symbolByName(name) {
    return this.byPlain.get(plainSymbol(name)) || null;
  }

  pipSize(sym) {
    return 10 ** -(sym?.details?.pipPosition ?? 4);
  }

  digits(sym) {
    return sym?.details?.digits ?? 5;
  }

  /** Lots <-> protocol volume ("cents" of units). */
  lotUnits(sym) { return (sym.details?.lotSize ?? 10000000) / 100; }
  volumeToLots(sym, volume) { return volume / (sym.details?.lotSize ?? 10000000); }
  lotsToVolume(sym, lots) { return Math.round(lots * (sym.details?.lotSize ?? 10000000)); }
  lotLimits(sym) {
    const ls = sym.details?.lotSize ?? 10000000;
    return { min: (sym.details?.minVolume ?? 100000) / ls, max: (sym.details?.maxVolume ?? 0) / ls, step: (sym.details?.stepVolume ?? 100000) / ls };
  }

  // ---- live prices ------------------------------------------------------------------------

  /** Keeps spot prices flowing for `ids` while `owner` wants them. */
  watch(owner, ids) {
    this.watchers.set(owner, new Set(ids.filter((id) => this.symbols.has(id))));
    this.scheduleSubscriptions();
  }

  unwatch(owner) {
    this.watchers.delete(owner);
    this.scheduleSubscriptions();
  }

  scheduleSubscriptions() {
    clearTimeout(this.subTimer);
    this.subTimer = setTimeout(() => this.flushSubscriptions(), 60);
  }

  async flushSubscriptions() {
    if (!this.client?.connected || !this.accountId) return;
    const wanted = new Set();
    for (const set of this.watchers.values()) for (const id of set) wanted.add(id);
    const add = [...wanted].filter((id) => !this.subscribed.has(id));
    const remove = [...this.subscribed].filter((id) => !wanted.has(id));
    for (const id of add) this.subscribed.add(id);
    for (const id of remove) this.subscribed.delete(id);
    await this.details(add).catch(() => {});
    if (add.length) this.acctReq(PT.SUBSCRIBE_SPOTS_REQ, { symbolId: add, subscribeToSpotTimestamp: true }).catch((e) => {
      if (e.code !== 'ALREADY_SUBSCRIBED') for (const id of add) this.subscribed.delete(id);
    });
    if (remove.length) this.acctReq(PT.UNSUBSCRIBE_SPOTS_REQ, { symbolId: remove }).catch(() => {});
  }

  quote(symbolId) {
    return this.quotes.get(symbolId) || null;
  }

  // ---- currency conversion ----------------------------------------------------------------

  /** Asks cTrader how to convert between two assets and keeps those prices flowing. */
  async ensureConversion(fromAssetId, toAssetId) {
    if (!fromAssetId || !toAssetId || fromAssetId === toAssetId) return;
    const key = `${fromAssetId}>${toAssetId}`;
    if (this.conversions.has(key)) return;
    this.conversions.set(key, null);
    try {
      const r = await this.acctReq(PT.SYMBOLS_FOR_CONVERSION_REQ, { firstAssetId: fromAssetId, lastAssetId: toAssetId });
      const chain = [];
      let cur = fromAssetId;
      for (const s of r.payload.symbol || []) {
        if (s.baseAssetId === cur) { chain.push({ symbolId: s.symbolId, invert: false }); cur = s.quoteAssetId; }
        else if (s.quoteAssetId === cur) { chain.push({ symbolId: s.symbolId, invert: true }); cur = s.baseAssetId; }
      }
      this.conversions.set(key, cur === toAssetId ? chain : []);
      const ids = new Set();
      for (const c of this.conversions.values()) for (const step of c || []) ids.add(step.symbolId);
      this.watch('conversion', [...ids]);
    } catch {
      this.conversions.delete(key);
    }
  }

  /** How many `to` one `from` buys right now (mid prices), or null while unknown. */
  rate(fromAssetId, toAssetId) {
    if (fromAssetId === toAssetId) return 1;
    const chain = this.conversions.get(`${fromAssetId}>${toAssetId}`);
    if (!chain) { this.ensureConversion(fromAssetId, toAssetId); return null; }
    if (!chain.length) return null;
    let r = 1;
    for (const step of chain) {
      const q = this.quotes.get(step.symbolId);
      if (!q || !(q.bid > 0) || !(q.ask > 0)) return null;
      const mid = (q.bid + q.ask) / 2;
      r *= step.invert ? 1 / mid : mid;
    }
    return r;
  }

  assetIdByName(name) {
    return this.assetByName.get(String(name).toUpperCase())?.assetId;
  }

  // ---- candles ----------------------------------------------------------------------------

  /** `count` bars of `tf` ending now (the last one forming). Built timeframes come from their base (time.js). */
  async bars(symbolId, tf, count, dayMode = 'ny') {
    if (tf.build) {
      const base = TF[tf.build];
      const per = Math.ceil(tf.sec / base.sec);
      const n = Math.min(count * per + per, base.sec >= DAY ? 4000 : 9000);
      const src = base.build ? await this.bars(symbolId, base, n, dayMode) : await this.nativeBars(symbolId, base, n);
      return aggregateBars(src, tf, dayMode).slice(-count);
    }
    return this.nativeBars(symbolId, tf, count);
  }

  async nativeBars(symbolId, tf, count) {
    const sym = this.symbols.get(symbolId);
    await this.details([symbolId]);
    const digits = this.digits(sym);
    const out = [];
    let to = this.now();
    let span = Math.min(count * tf.sec * 1.45 + 3 * DAY, MAX_SPAN_SEC[tf.id] || 30 * DAY) * 1000;
    let empty = 0;
    for (let guard = 0; out.length < count && guard < 40; guard++) {
      const from = Math.max(0, to - span);
      let r;
      try {
        r = await this.acctReq(PT.GET_TRENDBARS_REQ, {
          symbolId, period: tf.period, fromTimestamp: Math.floor(from), toTimestamp: Math.floor(to), count: count - out.length,
        });
      } catch (e) {
        if (e.code === 'INCORRECT_BOUNDARIES' && span > tf.sec * 1000 * 50) { span /= 2; continue; }
        throw e;
      }
      const got = (r.payload.trendbar || []).map((tb) => decodeTrendbar(tb, digits)).sort((a, b) => a.t - b.t);
      const older = out.length ? got.filter((b) => b.t < out[0].t) : got;
      if (!older.length) {
        if (++empty >= 3) break; // nothing further back (new symbol, or a long holiday)
        to = from;
        continue;
      }
      empty = 0;
      out.unshift(...older);
      to = older[0].t * 1000 - 1;
    }
    return out.slice(-count);
  }

  // ---- trading ----------------------------------------------------------------------------

  /**
   * Market or pending order. Market orders take the stop / target as distances (cTrader puts them
   * at fill price -/+ distance, so the risk stays what QuickLot worked out); pending orders take prices.
   */
  async placeOrder({ symbolId, side, type, volume, price, slDistance, tpDistance, sl, tp, comment, label = 'QuickLot' }) {
    const req = {
      symbolId, tradeSide: side === 'buy' ? TradeSide.BUY : TradeSide.SELL, volume, label,
      ...(comment ? { comment: comment.slice(0, 500) } : {}),
    };
    if (type === 'market') {
      req.orderType = OrderType.MARKET;
      if (slDistance > 0) req.relativeStopLoss = Math.round(slDistance * 1e5);
      if (tpDistance > 0) req.relativeTakeProfit = Math.round(tpDistance * 1e5);
    } else {
      req.orderType = type === 'limit' ? OrderType.LIMIT : OrderType.STOP;
      req.timeInForce = TimeInForce.GOOD_TILL_CANCEL;
      if (type === 'limit') req.limitPrice = price; else req.stopPrice = price;
      if (sl > 0) req.stopLoss = sl;
      if (tp > 0) req.takeProfit = tp;
    }
    return this.acctReq(PT.NEW_ORDER_REQ, req, { timeout: 30000 });
  }

  amendPosition(positionId, sl, tp) {
    const req = { positionId };
    if (sl > 0) req.stopLoss = sl;
    if (tp > 0) req.takeProfit = tp;
    return this.acctReq(PT.AMEND_POSITION_SLTP_REQ, req, { timeout: 30000 });
  }

  closePosition(positionId, volume) {
    return this.acctReq(PT.CLOSE_POSITION_REQ, { positionId, volume }, { timeout: 30000 });
  }

  cancelOrder(orderId) {
    return this.acctReq(PT.CANCEL_ORDER_REQ, { orderId }, { timeout: 30000 });
  }

  amendOrder(orderId, fields) {
    return this.acctReq(PT.AMEND_ORDER_REQ, { orderId, ...fields }, { timeout: 30000 });
  }

  async deals(fromMs, toMs) {
    const r = await this.acctReq(PT.DEAL_LIST_REQ, { fromTimestamp: Math.floor(fromMs), toTimestamp: Math.floor(toMs), maxRows: 500 });
    return r.payload.deal || [];
  }

  // ---- P&L --------------------------------------------------------------------------------

  startPnl() {
    clearInterval(this.pnlTimer);
    this.pnlTimer = setInterval(() => this.pollPnl(), 2000);
    this.pollPnl();
  }

  async pollPnl() {
    if (!this.positions.size) {
      if (this.pnl.size) { this.pnl.clear(); this.emit('pnl'); }
      return;
    }
    if (this.pnlBusy || !this.client?.connected) return;
    this.pnlBusy = true;
    try {
      const r = await this.acctReq(PT.GET_POSITION_UNREALIZED_PNL_REQ, {}, { timeout: 8000 });
      const d = r.payload.moneyDigits;
      this.pnl.clear();
      for (const x of r.payload.positionUnrealizedPnL || []) {
        this.pnl.set(x.positionId, { gross: money(x.grossUnrealizedPnL, d), net: money(x.netUnrealizedPnL, d) });
      }
      this.emit('pnl');
    } catch { /* next poll */ } finally {
      this.pnlBusy = false;
    }
  }

  /** Balance, equity, used / free margin and margin level in the deposit currency. */
  accountSummary() {
    if (!this.trader) return null;
    const balance = this.trader.balanceValue;
    let floating = 0, margin = 0;
    for (const p of this.positions.values()) {
      floating += this.pnl.get(p.positionId)?.net ?? 0;
      margin += money(p.usedMargin, p.moneyDigits);
    }
    const equity = balance + floating;
    return { balance, equity, floating, margin, free: equity - margin, level: margin > 0 ? (equity / margin) * 100 : null, ccy: this.trader.depositCcy };
  }
}

export const session = new Session();
