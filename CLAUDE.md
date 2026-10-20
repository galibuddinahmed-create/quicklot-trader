# QuickLot Trader - notes for working on this repo

Lean cTrader client for Android (demo accounts only) with the user's MT5 tools ported. The user (Galib) is not a coder: explain manual steps plainly, one at a time.

## Layout

- `app/src/main/java/com/gahmed/quicklottrader/` - thin Android shell. `MainActivity` hosts one WebView, serves `assets/web` at `https://appassets.androidplatform.net/web/` (`AssetServer`; ES modules don't load from file://), and exposes `window.QLAndroid` (getConfig, startLogin, exchangeCode, openExternal, vibrate, keepScreenOn). It calls back into the page through `window.QLNative.*` (onAuthResult, onTokenResult, onBack, onPause, onResume). `AuthActivity` shows cTrader's log-in page and catches the redirect URI to get the authorization code.
- `app/src/main/assets/web/` - the actual app, plain ES modules, no build step.
  - `js/ctrader/` - `protocol.js` (payload numbers, enums, error texts, reply normalization: enum names -> numbers, int64 strings -> numbers), `client.js` (one WebSocket, request/reply by clientMsgId, heartbeat, rate-limit lanes: history 5/s, other 50/s), `mock.js` (practice server speaking the same JSON), `livefeed.js` (OANDA price feed for live practice).
  - `js/core/` - `session.js` (auth, demo account, symbols, spots, candles, trading, P&L, conversions), `bars.js`, `time.js` (broker clock), `settings.js`, `strengthEngine.js`, `util.js`.
  - `js/ind/` - ports of the MT5 indicators (see below). Pure functions, tested in `tests/`.
  - `js/trade/` - `sizer.js` (QuickLot / Position Sizer lot math), `schedule.js` (market open?).
  - `js/ui/` - screens: `chart.js` (+ `primitives.js`), `quicklot.js`, `trades.js`, `watchlist.js`, `strengthView.js`, `more.js`, `connect.js`, `chartSettings.js`, `dom.js`, `bridge.js`. `main.js` wires them.
  - `vendor/lightweight-charts.mjs` - TradingView Lightweight Charts 5.2.1 standalone ESM (Apache 2.0, licence file next to it). Keep the attribution logo on.
- `tests/math.test.mjs` - `node --test "tests/*.test.mjs"`; CI runs it before the Gradle build.

## Ports of the user's MT5 code (master copies in the `mt5-indicators` repo, Desktop\mt5 indicator)

| Here | MT5 source | Notes |
|---|---|---|
| `ind/stochdiv.js` | StochDivergence.mq5 2.10 | FX5 rules, closed bars only, last 2000 bars. Colours from the template: main #6495ED, signal red dotted, bullish lines gold, bearish red, regular solid / hidden dotted. |
| `ind/pivots.js` | DailyPivots.mq5 1.42 | Fibonacci default, today's levels from yesterday's broker-clock D1 bar, bias + yesterday H/L/C. Pivots hidden on D1. `pivotHit` = CSM 2.80's PIVOT column. |
| `ind/roundnum.js` | Include/RoundNumberStep.mqh | Same classes and fit band. The remembered step (MT5's RN2_STEP_ global variable) is `localStorage ql.rnStep`; the per-instrument distance (DailyPivots_RoundLines.csv) is `settings.roundDist`. |
| `ind/strength.js` | Include/CurrencyStrengthCore.mqh + CSM 2.80 scanner + PairStrengthSpread 1.30 | H1 + H4 (65/35), ROC 14, ATR-normalized, z-score cap 10, EMA 3 over 12 bars, waits for all pairs (60 s timeout). |
| `ind/ta.js` | MT5 built-ins | iATR = SMA of TR; iADX = MT5's EMA-smoothed variant (not Wilder); EMA seeded with the first price; BB population SD. |
| `ui/primitives.js` CountdownPrimitive | CandleCountdown.mq5 | 25 px right of the candle at the bid, warning colour #FF4500 in the last 30 s. |
| `trade/sizer.js` | QuickLot Panel 1.10 / Position Sizer 3.16c | lots = risk / (SL x value per lot + 2 x one-way commission), floor to step, then raised to the minimum lot (risk shown above target, amber). |

## Connection modes (`session.mode`)

- `api` - the real cTrader Open API, demo server only.
- `practice` - `MockServer({ kind: 'sim' })`: made-up but consistent prices, account in `localStorage ql.practice`.
- `live` - "live practice", `MockServer({ kind: 'live', token })`: real prices = the mid of OANDA's demo bid / ask (`livefeed.js`, polled every second, candles `price=M` with `dailyAlignment=17 America/New_York`), with the app's own raw-account spread (`RAW_SPREAD_PIPS` table x `settings.live.spreadFactor`) and commission (`settings.live.commission`, USD per lot per side, default 2.25 = Fusion). OANDA's own spread is never used: the user chose this because OANDA's spreads are too wide. Fills are simulated; account in `ql.livepractice`; OANDA token in `ql.oanda`. OANDA's REST API sends CORS headers, so no native code is involved. The market is "closed" when OANDA marks prices non-tradeable.

## Rules that aren't obvious from the code

- **Broker clock = New York + 7 h** (Fusion Markets MT5). cTrader's own H4 / D1 bars are UTC-based, so H4 and D1 are built from H1 (`session.bars` with `tf.build`), and pivots use broker-clock days. Settings can switch the day end to UTC and the time axis to phone / UTC.
- **All 21 MT5 timeframes** (`time.js TIMEFRAMES`). Only M1, M2, M4, M5, M10, M15, M30, H1 and daily (`TF.D1N`) are downloaded - the set both cTrader and OANDA have (OANDA has no M3). M3 <- M1, M6 <- M2, M12 <- M4, M20 <- M10, H2-H12 and D1 <- H1, W1 / MN1 <- D1N. W1 starts Sunday 00:00 broker time like MT5; `barStart` takes the clock offset at the bar's start so a week / month with a US clock change stays one bar. The chart's top row shows the pinned ones (`settings.tfBar`), the ⋯ sheet all of them.
- **Reset button (⌖)** = `ChartView.resetView()`: newest bars, default spacing, auto-scale on. `settings.centerPrice` (default on) makes every price-pane series' `autoscaleInfoProvider` symmetric around the bid while the newest candle is on screen, so the price sits mid-chart.
- **Demo only**: always `HOSTS.demo`; live accounts are filtered out in `session.connectAndAuth`.
- Market orders send SL / TP as **relative** distances (`relativeStopLoss`), as cTrader requires; pending orders send absolute prices.
- The OAuth token exchange must run natively (`MainActivity.exchangeCode`): `openapi.ctrader.com/apps/token` sends no CORS headers. Token refresh runs over the WebSocket (`REFRESH_TOKEN_REQ`).
- Redirect URI default `https://localhost/quicklot-trader` (editable on the Connect screen). The page is never loaded: `AuthActivity` intercepts it.
- Client ID / secret: typed on the Connect screen, or baked in from the repo secrets `CTRADER_CLIENT_ID` / `CTRADER_CLIENT_SECRET` (BuildConfig, `QLAndroid.getConfig()`).
- Lightweight Charts squashes bar spacing to the minimum while the chart has no width, so `ChartView.initialZoom()` re-applies it once the width is known.

## Building and testing

- No Java / Android Studio on this PC. Edit -> commit -> push -> GitHub Actions builds the signed APK and publishes it on Releases (fixed link `.../releases/latest/download/QuickLot-Trader.apk`). Same signing key and 4 secrets as the other apps (Desktop\chat-notifier-signing).
- Browser testing: serve `app/src/main/assets/web` over http (no-cache) and open `index.html`; use **practice mode**. For live practice without a real token, serve the repo root instead and swap `window.fetch` for `tests/fake-oanda.mjs` before starting. The cTrader log-in only works in the APK. `window.QL` gives the session / chart / quicklot objects in the console.
- In the APK, `chrome://inspect` works only in debug builds (WebView debugging is off in release).
