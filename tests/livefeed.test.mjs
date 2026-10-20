// Live practice: the OANDA price feed and the practice server running on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeOanda } from './fake-oanda.mjs';

const W = '../app/src/main/assets/web/js';
const { parseTime, parseCandles, buildSymbols, OandaFeed } = await import(`${W}/ctrader/livefeed.js`);
const { MockServer } = await import(`${W}/ctrader/mock.js`);
const { PT, CommissionType } = await import(`${W}/ctrader/protocol.js`);
const { settings } = await import(`${W}/core/settings.js`);
const { decodeTrendbar } = await import(`${W}/core/bars.js`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('OANDA times and candles are read in both time formats', () => {
  assert.equal(parseTime('2026-10-21T10:00:00.123456789Z'), Date.UTC(2026, 9, 21, 10) / 1000);
  assert.equal(parseTime('1792576800.000000000'), 1792576800);
  const bars = parseCandles({ candles: [
    { time: '2026-10-21T11:00:00.000000000Z', volume: 3, mid: { o: '1.1', h: '1.2', l: '1.0', c: '1.15' } },
    { time: '2026-10-21T10:00:00.000000000Z', volume: 2, mid: { o: '1.0', h: '1.1', l: '0.9', c: '1.1' } },
  ] });
  assert.deepEqual(bars.map((b) => b.t), [Date.UTC(2026, 9, 21, 10) / 1000, Date.UTC(2026, 9, 21, 11) / 1000]);
  assert.equal(bars[1].c, 1.15);
});

test("the symbol list keeps the app's names and drops what the app doesn't use", () => {
  const syms = buildSymbols([
    { name: 'EUR_USD', pipLocation: -4, displayPrecision: 5 }, { name: 'XAU_USD', pipLocation: -2, displayPrecision: 3 },
    { name: 'DE30_EUR', pipLocation: 0, displayPrecision: 1 }, { name: 'ZAR_JPY', pipLocation: -2, displayPrecision: 3 },
  ]);
  assert.deepEqual(syms.map((s) => s.name), ['EURUSD', 'XAUUSD', 'GER40']);
  const eu = syms[0];
  assert.equal(eu.digits, 5);
  assert.equal(eu.pipPosition, 4);
  assert.equal(eu.lotSize, 10000000); // 100,000 units, in cents
  assert.ok(Math.abs(eu.rawSpread - 0.00001) < 1e-12); // 0.1 pip
  assert.equal(syms[2].commissionable, false);
});

test('a bad OANDA token gives a clear message', async () => {
  const fake = fakeOanda();
  const feed = new OandaFeed('wrong', fake.fetch);
  await assert.rejects(feed.init(), /did not accept the API token/);
});

test("live practice quotes OANDA's mid with the app's raw spread, and charges the set commission", async () => {
  const fake = fakeOanda();
  globalThis.fetch = fake.fetch;
  settings.v.live = { spreadFactor: 1, commission: 2.25 };
  const server = new MockServer({ kind: 'live', token: 'good-token' });
  await server.ready;
  try {
    const eu = server.symbols.find((s) => s.name === 'EURUSD');
    const q = server.quote(eu);
    assert.ok(Math.abs(q.ask - q.bid - 0.00001) < 1e-9, `spread should be 0.1 pip, got ${q.ask - q.bid}`);
    settings.v.live.spreadFactor = 3;
    const q3 = server.quote(eu);
    assert.ok(Math.abs(q3.ask - q3.bid - 0.00003) < 1e-9);
    settings.v.live.spreadFactor = 1;

    const d = server.full(eu);
    assert.equal(d.commissionType, CommissionType.USD_PER_LOT);
    assert.equal(d.preciseTradingCommissionRate, 225000000);
    assert.equal(server.full(server.symbols.find((s) => s.name === 'US30')).preciseTradingCommissionRate, undefined);
    assert.ok(Math.abs(server.oneWayCommission(eu, eu.lotSize / 2) - 1.125) < 1e-9); // half a lot

    // candles: OANDA mid minus half the spread = bid bars, like cTrader / MT5
    const bars = (await server.trendbars({ symbolId: eu.symbolId, period: 9, count: 50, toTimestamp: Date.now() })).map((b) => decodeTrendbar(b, 5));
    assert.equal(bars.length, 50);
    assert.ok(bars.every((b) => b.h >= b.c && b.l <= b.c && b.l <= b.o));
    assert.equal(bars.at(-1).c, server.quote(eu).bid);
    assert.equal(bars[1].t - bars[0].t, 3600);
  } finally {
    server.destroy();
  }
});

test('live practice refuses orders while the market is closed', async () => {
  const fake = fakeOanda({ tradeable: false });
  globalThis.fetch = fake.fetch;
  const server = new MockServer({ kind: 'live', token: 'good-token' });
  await server.ready;
  const got = [];
  const socket = { _deliver: (m) => got.push(JSON.parse(m)), close: () => {} };
  server.connect(socket);
  try {
    const eu = server.symbols.find((s) => s.name === 'EURUSD');
    server.dispatch(socket, { payloadType: PT.NEW_ORDER_REQ, clientMsgId: 'x', payload: { symbolId: eu.symbolId, orderType: 1, tradeSide: 1, volume: 100000 } });
    await sleep(80);
    const err = got.find((m) => m.clientMsgId === 'x');
    assert.equal(err.payloadType, PT.ORDER_ERROR_EVENT);
    assert.equal(err.payload.errorCode, 'MARKET_CLOSED');
  } finally {
    server.destroy();
  }
});
