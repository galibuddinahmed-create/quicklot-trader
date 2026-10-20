// A stand-in for OANDA's practice REST API (only what livefeed.js calls), for tests.
// Prices move a little on every pricing request; candles are a gentle wave.

const INSTRUMENTS = [
  ['EUR_USD', 'CURRENCY', -4, 5, 1.1650], ['GBP_USD', 'CURRENCY', -4, 5, 1.3350], ['USD_JPY', 'CURRENCY', -2, 3, 151.20],
  ['AUD_USD', 'CURRENCY', -4, 5, 0.6550], ['NZD_USD', 'CURRENCY', -4, 5, 0.5750], ['USD_CAD', 'CURRENCY', -4, 5, 1.3950],
  ['USD_CHF', 'CURRENCY', -4, 5, 0.7980], ['EUR_JPY', 'CURRENCY', -2, 3, 176.15], ['XAU_USD', 'METAL', -2, 3, 4150.0],
  ['US30_USD', 'CFD', 0, 1, 47250.0], ['ZAR_JPY', 'CURRENCY', -2, 3, 8.5],
];

export function fakeOanda({ token = 'good-token', tradeable = true } = {}) {
  let tick = 0;
  const calls = [];
  const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  const fetchFn = async (url, opts = {}) => {
    calls.push(url);
    if (opts.headers?.Authorization !== `Bearer ${token}`) return json(401, { errorMessage: 'Insufficient authorization' });
    const u = new URL(url);
    const p = u.pathname;
    if (p === '/v3/accounts') return json(200, { accounts: [{ id: '101-004-1234567-001', tags: [] }] });
    if (p.endsWith('/instruments')) {
      return json(200, { instruments: INSTRUMENTS.map(([name, type, pipLocation, displayPrecision]) => ({ name, type, displayName: name.replace('_', '/'), pipLocation, displayPrecision })) });
    }
    if (p.endsWith('/pricing')) {
      tick++;
      const names = u.searchParams.get('instruments').split(',');
      return json(200, {
        time: '2026-10-21T10:00:00.000000000Z',
        prices: names.map((n) => {
          const ins = INSTRUMENTS.find((i) => i[0] === n);
          const mid = ins[4] * (1 + 0.0001 * Math.sin(tick));
          const half = ins[4] * 0.00006; // OANDA's own (wide) spread, which the app must ignore
          return { instrument: n, time: '2026-10-21T10:00:00.123456789Z', status: tradeable ? 'tradeable' : 'non-tradeable',
            bids: [{ price: String(mid - half), liquidity: 1e6 }], asks: [{ price: String(mid + half), liquidity: 1e6 }] };
        }),
      });
    }
    const m = p.match(/^\/v3\/instruments\/([A-Z0-9_]+)\/candles$/);
    if (m) {
      const ins = INSTRUMENTS.find((i) => i[0] === m[1]);
      const secs = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D: 86400 }[u.searchParams.get('granularity')];
      const count = Number(u.searchParams.get('count'));
      const to = u.searchParams.get('to') ? Date.parse(u.searchParams.get('to')) / 1000 : Date.now() / 1000;
      const last = Math.floor(to / secs) * secs;
      const candles = [];
      for (let i = count - 1; i >= 0; i--) {
        const t = last - i * secs;
        const base = ins[4] * (1 + 0.002 * Math.sin(t / 7200));
        const d = ins[4] * 0.0004;
        candles.push({ complete: i > 0, volume: 50, time: new Date(t * 1000).toISOString().replace('.000Z', '.000000000Z'),
          mid: { o: String(base), h: String(base + d), l: String(base - d), c: String(base + d / 2) } });
      }
      return json(200, { instrument: m[1], granularity: u.searchParams.get('granularity'), candles });
    }
    return json(404, {});
  };
  return { fetch: fetchFn, calls };
}
