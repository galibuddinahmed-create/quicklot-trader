// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';

const W = '../app/src/main/assets/web/js';
const TFmod = await import(`${W}/core/time.js`);
const { usDst, brokerOffset, barStart, TF, HOUR, forexWeekendClosed } = TFmod;
const { aggregateBars, applyTick, decodeTrendbar } = await import(`${W}/core/bars.js`);
const { sma, ema, atr, adx, bollinger } = await import(`${W}/ind/ta.js`);
const { stochDivergence } = await import(`${W}/ind/stochdiv.js`);
const { pivotLevels, dailyPivots, pivotHit } = await import(`${W}/ind/pivots.js`);
const { rnClass, rnStep, roundLevels } = await import(`${W}/ind/roundnum.js`);
const { CCY, calculateStrength, strengthOnTF, STRENGTH_DEFAULTS, pairStatus, rankOrder } = await import(`${W}/ind/strength.js`);
const { riskMoney, lotsForRisk, commissionPerLot, placeLevels, pendingKind } = await import(`${W}/trade/sizer.js`);
const { normalize } = await import(`${W}/ctrader/protocol.js`);

const utc = (s) => Date.parse(s) / 1000;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

// a reproducible random walk of bars, one per `sec`
function walk(n, { start = 1.1, vol = 0.001, sec = 3600, seed = 1, t0 = utc('2026-09-01T00:00:00Z') } = {}) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  const bars = [];
  let p = start;
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o + rnd() * vol * 2;
    const h = Math.max(o, c) + Math.abs(rnd()) * vol;
    const l = Math.min(o, c) - Math.abs(rnd()) * vol;
    bars.push({ t: t0 + i * sec, o, h, l, c, v: 10 });
    p = c;
  }
  return bars;
}

test('US daylight saving switches on the US dates', () => {
  assert.equal(usDst(utc('2026-03-08T06:59:00Z')), false);
  assert.equal(usDst(utc('2026-03-08T07:00:00Z')), true);
  assert.equal(usDst(utc('2026-11-01T05:59:00Z')), true);
  assert.equal(usDst(utc('2026-11-01T06:00:00Z')), false);
  assert.equal(brokerOffset(utc('2026-07-01T00:00:00Z')), 3 * HOUR);
  assert.equal(brokerOffset(utc('2026-12-01T00:00:00Z')), 2 * HOUR);
});

test('H4 and D1 bars start on the New York close clock', () => {
  const t = utc('2026-10-20T12:30:00Z'); // broker 15:30 (GMT+3)
  assert.equal(barStart(t, TF.D1), utc('2026-10-19T21:00:00Z'));
  assert.equal(barStart(t, TF.H4), utc('2026-10-20T09:00:00Z'));
  assert.equal(barStart(t, TF.H1), utc('2026-10-20T12:00:00Z'));
  assert.equal(barStart(utc('2026-12-02T12:30:00Z'), TF.D1), utc('2026-12-01T22:00:00Z')); // winter GMT+2
  assert.equal(barStart(t, TF.D1, 'utc'), utc('2026-10-20T00:00:00Z'));
});

test('all 21 MT5 timeframes, and the built ones start where MT5 starts them', () => {
  const { TIMEFRAMES, barEnd } = TFmod;
  assert.deepEqual(TIMEFRAMES.map((t) => t.id), ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M10', 'M12', 'M15', 'M20', 'M30',
    'H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'H12', 'D1', 'W1', 'MN1']);
  for (const t of TIMEFRAMES) assert.ok(t.period || t.build, `${t.id} needs a download period or a base`);
  const t = utc('2026-10-21T13:47:00Z'); // Wednesday, broker 16:47 (GMT+3)
  assert.equal(barStart(t, TF.M3), utc('2026-10-21T13:45:00Z'));
  assert.equal(barStart(t, TF.M20), utc('2026-10-21T13:40:00Z'));
  assert.equal(barStart(t, TF.H3), utc('2026-10-21T12:00:00Z')); // broker 15:00
  assert.equal(barStart(t, TF.H8), utc('2026-10-21T13:00:00Z')); // broker 16:00
  assert.equal(barStart(t, TF.H12), utc('2026-10-21T09:00:00Z')); // broker 12:00
  assert.equal(barStart(t, TF.W1), utc('2026-10-17T21:00:00Z')); // Sunday 00:00 broker
  assert.equal(barStart(t, TF.MN1), utc('2026-09-30T21:00:00Z')); // 1 October 00:00 broker
  assert.equal(barEnd(barStart(t, TF.MN1), TF.MN1), utc('2026-10-31T21:00:00Z'));
  // November 2026 has the US clock change (Sunday 1st): still one monthly bar, starting at the
  // broker's 1 November 00:00 (GMT+3, before the change)
  const nov = [utc('2026-11-02T12:00:00Z'), utc('2026-11-20T12:00:00Z'), utc('2026-11-30T12:00:00Z')].map((x) => barStart(x, TF.MN1));
  assert.deepEqual([...new Set(nov)], [utc('2026-10-31T21:00:00Z')]);
  // March 2027: the change is on the 14th, mid-month
  const mar = [utc('2027-03-02T12:00:00Z'), utc('2027-03-25T12:00:00Z')].map((x) => barStart(x, TF.MN1));
  assert.equal(new Set(mar).size, 1);
  const m1 = walk(30, { sec: 60, t0: utc('2026-10-21T13:00:00Z') });
  const m3 = aggregateBars(m1, TF.M3);
  assert.equal(m3.length, 10);
  assert.equal(m3[1].o, m1[3].o);
  assert.equal(m3[1].c, m1[5].c);
});

test('forex weekend is Friday 17:00 to Sunday 17:00 New York', () => {
  assert.equal(forexWeekendClosed(utc('2026-10-23T20:59:00Z')), false); // Fri 16:59 NY
  assert.equal(forexWeekendClosed(utc('2026-10-23T21:00:00Z')), true);
  assert.equal(forexWeekendClosed(utc('2026-10-25T20:59:00Z')), true); // Sun 16:59 NY
  assert.equal(forexWeekendClosed(utc('2026-10-25T21:00:00Z')), false);
});

test('H1 bars aggregate into broker-clock days and ticks extend them', () => {
  const h1 = walk(72, { t0: utc('2026-10-19T21:00:00Z') });
  const d1 = aggregateBars(h1, TF.D1);
  assert.equal(d1.length, 3);
  assert.equal(d1[0].t, utc('2026-10-19T21:00:00Z'));
  assert.equal(d1[0].o, h1[0].o);
  assert.equal(d1[0].c, h1[23].c);
  assert.equal(d1[0].h, Math.max(...h1.slice(0, 24).map((b) => b.h)));
  const last = d1[2];
  assert.equal(applyTick(d1, TF.D1, last.h + 0.01, utc('2026-10-22T20:59:00Z')), 'update');
  assert.equal(d1[2].h, last.h);
  assert.equal(applyTick(d1, TF.D1, 1.2, utc('2026-10-22T21:00:00Z')), 'new');
  assert.equal(d1.length, 4);
});

test('trendbars decode from low + deltas', () => {
  const b = decodeTrendbar({ low: 108000, deltaOpen: 20, deltaHigh: 50, deltaClose: 10, utcTimestampInMinutes: 29000000, volume: 7 }, 5);
  assert.deepEqual(b, { t: 29000000 * 60, o: 1.0802, h: 1.0805, l: 1.08, c: 1.0801, v: 7 });
});

test('protocol replies are normalized', () => {
  const p = normalize({ tradeSide: 'SELL', positionId: '123456', comment: '42', symbolName: 'EURUSD', price: '1.5', list: ['7'] });
  assert.deepEqual(p, { tradeSide: 2, positionId: 123456, comment: '42', symbolName: 'EURUSD', price: 1.5, list: [7] });
});

test('moving averages, ATR and Bollinger follow MT5', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5]);
  const e = ema([1, 2, 3], 3);
  near(e[1], 1.5);
  near(e[2], 2.25);
  const a = atr([2, 3, 4, 5], [1, 2, 3, 4], [1.5, 2.5, 3.5, 4.5], 2);
  assert.ok(Number.isNaN(a[1]));
  near(a[2], 1.5); // TR = 1.5, 1.5
  const bb = bollinger([1, 2, 3], 3, 2);
  near(bb.mid[2], 2);
  near(bb.up[2] - 2, 2 * Math.sqrt(2 / 3));
});

test('ADX: a steady uptrend has +DI above -DI and a rising ADX', () => {
  const n = 60;
  const h = [], l = [], c = [];
  for (let i = 0; i < n; i++) { l.push(1 + i * 0.01); h.push(1.02 + i * 0.01); c.push(1.015 + i * 0.01); }
  const r = adx(h, l, c, 14);
  assert.ok(r.pdi[n - 1] > r.ndi[n - 1]);
  assert.ok(r.adx[n - 1] > r.adx[20]);
});

test('daily pivots match the US2000 example in docs/DailyPivots.md', () => {
  const lv = pivotLevels(2797.04, 2762.14, 2794.74, 'fib').map((x) => Number(x.toFixed(2)));
  assert.deepEqual(lv, [2749.74, 2763.07, 2771.31, 2784.64, 2797.97, 2806.21, 2819.54]);
  near(pivotLevels(2797.04, 2762.14, 2794.74, 'standard')[4], 2807.14, 1e-6);
  const st = dailyPivots([{ t: 0, h: 2797.04, l: 2762.14, c: 2794.74 }, { t: 1, h: 2800, l: 2770, c: 2790 }], 2790);
  assert.equal(st.bias, 'BULLISH');
  const hit = pivotHit([{ t: 0, h: 2797.04, l: 2762.14, c: 2794.74 }, { t: 1, h: 2806.21, l: 2770, c: 2790 }], 1, 2);
  assert.equal(hit.level, 2); // touches R2 exactly
});

test('round-number spacing follows RoundNumberStep.mqh', () => {
  assert.equal(rnClass({ name: 'EURUSD', base: 'EUR', quote: 'USD' }), 'forex');
  assert.equal(rnClass({ name: 'XAUUSD', base: 'XAU', quote: 'USD' }), 'other');
  assert.equal(rnClass({ name: 'US30', base: 'US30', quote: 'USD' }), 'wide');
  assert.equal(rnClass({ name: 'GER40', category: 'Indices' }), 'index');
  assert.equal(rnClass({ name: 'XTIUSD' }), 'oil');
  near(rnStep({ cls: 'forex', adr: 0.006, digits: 5 }), 0.01);
  near(rnStep({ cls: 'forex', adr: 0.25, digits: 5 }), 0.1); // USDMXN: 1000 pips
  near(rnStep({ cls: 'forex', adr: 1.2, digits: 3 }), 1); // USDJPY 150.00 / 151.00
  assert.equal(rnStep({ cls: 'wide', adr: 600, digits: 2 }), 1000);
  assert.equal(rnStep({ cls: 'index', adr: 300, digits: 2 }), 100);
  assert.equal(rnStep({ cls: 'index', adr: 1700, digits: 2 }), 1000); // JPN225
  assert.equal(rnStep({ cls: 'other', adr: 60, digits: 2 }), 100); // gold
  const lv = roundLevels(1.0812, 1.0960, 0.01, true, 5);
  assert.deepEqual(lv.map((x) => [x.price, x.major]), [[1.085, false], [1.09, true], [1.095, false]]);
});

test('stochastic divergence: mirrored prices swap bullish and bearish signals', () => {
  const bars = walk(600, { sec: 300, seed: 7 });
  const r = stochDivergence(bars);
  assert.ok(r.arrows.length > 0, 'expected some divergences on 600 random bars');
  for (const a of r.arrows) assert.ok(a.i <= bars.length - 3, 'signals must use closed bars only');
  for (let i = 0; i < bars.length; i++) if (Number.isFinite(r.main[i])) assert.ok(r.main[i] >= 0 && r.main[i] <= 100);
  const mirrored = bars.map((b) => ({ ...b, o: -b.o, c: -b.c, h: -b.l, l: -b.h }));
  const m = stochDivergence(mirrored);
  const key = (x, flip) => `${x.i}:${flip ? (x.kind === 'bull' ? 'bear' : 'bull') : x.kind}`;
  assert.deepEqual(m.arrows.map((x) => key(x, true)).sort(), r.arrows.map((x) => key(x, false)).sort());
});

test('currency strength: z-scores sum to zero and a rising currency ranks first', () => {
  const o = { ...STRENGTH_DEFAULTS };
  const pairs = [];
  let seed = 3;
  for (let bi = 0; bi < CCY.length; bi++) {
    for (let qi = bi + 1; qi < CCY.length; qi++) {
      const bars = walk(200, { seed: seed++ });
      // EUR trends up: pairs with EUR as base rise, the pair with EUR as quote falls
      const sign = CCY[bi] === 'EUR' ? 1 : CCY[qi] === 'EUR' ? -1 : 0;
      for (let i = 150; i < 200 && sign; i++) {
        const d = sign * (i - 149) * 0.002;
        bars[i] = { ...bars[i], o: bars[i].o + d, h: bars[i].h + d, l: bars[i].l + d, c: bars[i].c + d };
      }
      pairs.push({ bi, qi, bars });
    }
  }
  const one = strengthOnTF(pairs, o);
  near(one.out.reduce((s, v) => s + v, 0), 0, 1e-9);
  const res = calculateStrength({ prim: pairs, conf: pairs, resolvedPairs: 28, elapsedSec: 0 }, o);
  assert.equal(res.loading, false);
  assert.equal(CCY[rankOrder(res).order[0]], 'EUR');
  const half = calculateStrength({ prim: pairs.slice(0, 10), conf: pairs.slice(0, 10), resolvedPairs: 28, elapsedSec: 5 }, o);
  assert.equal(half.loading, true, 'waits for every pair before showing values');
});

test('pair strength chip', () => {
  assert.equal(pairStatus(1.2, -0.5, 1).text, 'POTENTIAL BUY');
  assert.equal(pairStatus(-0.4, 0.3, 1).text, 'GAP < 1.00');
  assert.equal(pairStatus(0.4, 0.3, 1).text, 'BOTH STRONG');
});

test('QuickLot lot size: risk / (SL value + 2 x commission), rounded down to the step', () => {
  assert.equal(riskMoney(10000, 0.5), 50);
  assert.equal(riskMoney(1234.567, 1), 12.34);
  const base = { riskMoney: 50, slDistance: 0.0025, unitValue: 100000, minLots: 0.01, maxLots: 100, stepLots: 0.01 };
  assert.equal(lotsForRisk(base).lots, 0.2);
  assert.equal(lotsForRisk({ ...base, commissionPerLot: 3.5 }).lots, 0.19);
  const tiny = lotsForRisk({ ...base, riskMoney: 0.5 });
  assert.equal(tiny.lots, 0.01);
  assert.equal(tiny.adjusted, 'min');
  // 30 USD per million on 1 lot EURUSD at 1.17 = 3.51 USD one way
  const c = commissionPerLot({ commissionType: 1, preciseTradingCommissionRate: 30e8 }, 100000, { usdToDeposit: 1, quoteToDeposit: 1, baseToUsd: 1.17, price: 1.17 });
  near(c, 3.51, 1e-9);
});

test('QuickLot BUY / SELL mirror levels onto the right side', () => {
  assert.deepEqual(placeLevels('buy', 1.1, 1.102, 1.095, 5), { sl: 1.098, tp: 1.105 });
  assert.deepEqual(placeLevels('sell', 1.1, 1.102, 1.095, 5), { sl: 1.102, tp: 1.095 });
  assert.equal(pendingKind('buy', 1.09, 1.0999, 1.1), 'limit');
  assert.equal(pendingKind('sell', 1.09, 1.0999, 1.1), 'stop');
});
