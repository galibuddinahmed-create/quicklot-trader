# QuickLot Trader

A lean Android trading app for **cTrader demo accounts**, with the tools from the MT5 setup built in:

- **QuickLot order card**: risk % and stop loss in, lots out (Position Sizer's formula, commission included), R:R, spread, BUY / SELL that place the lines for that direction first and ask before sending. Market and pending (limit / stop) orders. Drag the entry / SL / TP lines on the chart.
- **Template "regular currency pair ltf"** on the chart: Bollinger Bands (20, 2), EMA 200, DailyPivots (Fibonacci, daily bias, yesterday's H/L/C, round numbers), CandleCountdown, PairStrengthSpread, and StochDivergence (5, 3, 3) with its divergence lines and arrows. Extra moving averages can be added.
- **Currency strength**: the CurrencyStrengthMatrix ranking (H1 + H4, ATR-normalized) and POTENTIAL TRADES with PIVOT / ADX / STR / GAP.
- Watchlist, open positions (modify SL / TP, close all or part), pending orders, last week's history.
- **Practice mode** with simulated prices, so everything can be tried before Spotware approves the Open API app.
- **Live practice**: real market prices (the middle of a free OANDA demo account's quotes) with raw-account spreads and commission you set, and trades simulated in the app. Needs an OANDA demo account's API token (oanda.com → Manage API Access → Generate).

Only demo accounts are used: the app connects to cTrader's demo server and hides live accounts.

## Install

Download **QuickLot-Trader.apk** from the latest release:
https://github.com/galibuddinahmed-create/quicklot-trader/releases/latest/download/QuickLot-Trader.apk

## Connecting a cTrader demo account

1. Register an app at https://openapi.ctrader.com (Applications → Add new app) and wait for Spotware's approval email.
2. In the approved app, add this **Redirect URI**: `https://localhost/quicklot-trader`
3. In QuickLot Trader, paste the app's **Client ID** and **Client secret** and tap **Log in with cTrader**. Log in with your cTrader ID and allow access to your demo account.

## How it is built

The app is a web page (`app/src/main/assets/web`) inside an Android WebView. The page talks to cTrader's Open API (JSON over WebSocket, `wss://demo.ctraderapi.com:5036`) directly; the Android side only adds the log-in window, the token exchange, vibration, keep-screen-on and the back button. Charts use [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache 2.0).

GitHub Actions runs the math tests (`node --test "tests/*.test.mjs"`), builds the signed APK and publishes it on the Releases page.
