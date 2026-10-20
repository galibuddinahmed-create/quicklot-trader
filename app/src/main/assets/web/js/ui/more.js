// "More" screen: the account, QuickLot defaults, clocks, screen and practice settings, about.

import { h, clear, toggle, numberInput, selectBox, confirmBox, toast } from './dom.js';
import { fmtMoney, parseNum } from '../core/util.js';
import { bridge } from './bridge.js';
import { currentPracticeServer } from '../ctrader/mock.js';

export class MoreView {
  constructor(root, { session, settings, onLogout, onChartSettings, version }) {
    this.session = session;
    this.settings = settings;
    this.onLogout = onLogout;
    this.onChartSettings = onChartSettings;
    this.version = version;
    this.root = root;
    this.body = h('div', { class: 'screen-pad' });
    root.append(this.body);
    session.on('account', () => this.render());
    session.on('trader', () => { if (root.classList.contains('active')) this.renderAccount(); });
  }

  render() {
    const s = this.session, v = this.settings.v;
    const set = (fn) => this.settings.update(fn);
    const num = (value, apply, min = 0) => numberInput({ value: String(value), cls: 'small', onChange: (t) => {
      const x = parseNum(t);
      if (x > min) set((st) => apply(st, x));
    } });
    const field = (label, input, hint) => h('label', { class: 'field inline' }, h('span', {}, label, hint ? h('small', {}, hint) : null), input);
    this.accountBox = h('div', { class: 'card group' });

    clear(this.body,
      this.accountBox,
      h('div', { class: 'card group' }, h('div', { class: 'group-title' }, 'QuickLot order card'),
        field('Default risk %', num(v.riskPct, (st, x) => { st.riskPct = x; }), 'of balance'),
        field('TP multiplier', num(v.tpMultiplier, (st, x) => { st.tpMultiplier = x; }), 'TP = SL distance × this'),
        field('Default SL', num(v.slAtrMultiple, (st, x) => { st.slAtrMultiple = x; }), '× ATR(14) of the chart'),
        toggle('Add a TP by default', v.autoTp, (on) => set((st) => { st.autoTp = on; })),
        toggle('Ask before sending', v.askBeforeSending, (on) => set((st) => { st.askBeforeSending = on; }), 'Off = "Instant": BUY / SELL send at once'),
        toggle('Start comments with the timeframe', v.commentTimeframe, (on) => set((st) => { st.commentTimeframe = on; }), 'e.g. "M30 breakout"')),
      h('div', { class: 'card group' }, h('div', { class: 'group-title' }, 'Chart'),
        h('button', { class: 'btn wide', onclick: () => this.onChartSettings() }, 'Indicators…'),
        field('Time on the chart', selectBox([
          { value: 'broker', label: 'Broker time (NY close, like MT5)' }, { value: 'phone', label: "Phone's time" }, { value: 'utc', label: 'UTC' },
        ], v.axisTime, (x) => set((st) => { st.axisTime = x; }))),
        field('Day ends at', selectBox([
          { value: 'ny', label: 'New York 17:00 (Fusion MT5)' }, { value: 'utc', label: 'UTC midnight' },
        ], v.dayMode, (x) => set((st) => { st.dayMode = x; })), 'H4 / D1 candles and pivots')),
      h('div', { class: 'card group' }, h('div', { class: 'group-title' }, 'Screen'),
        toggle('Keep the screen on', v.keepScreenOn, (on) => { set((st) => { st.keepScreenOn = on; }); bridge.keepScreenOn(on); })),
      s.mode === 'live' ? h('div', { class: 'card group' }, h('div', { class: 'group-title' }, 'Live practice'),
        h('p', { class: 'muted small' }, 'Live market prices (the middle of OANDA\'s demo bid / ask) with these raw-account costs around them. Trades are simulated in the app.'),
        field('Spread', num(v.live.spreadFactor, (st, x) => { st.live.spreadFactor = x; }), '× typical raw spread (EURUSD 0.1 pip, GBPJPY 0.9 …)'),
        field('Commission', num(v.live.commission, (st, x) => { st.live.commission = x; currentPracticeServer('live')?.symbolsChanged(); }, -1), 'USD per lot, each side (Fusion: 2.25)'),
        h('button', { class: 'btn wide danger', onclick: () => this.resetPractice() }, 'Reset live practice account to 10,000 USD')) : null,
      s.mode === 'practice' ? h('div', { class: 'card group' }, h('div', { class: 'group-title' }, 'Practice'),
        h('p', { class: 'muted small' }, 'Simulated prices; nothing goes to cTrader.'),
        h('button', { class: 'btn wide danger', onclick: () => this.resetPractice() }, 'Reset practice account to 10,000 USD')) : null,
      h('div', { class: 'card group about' }, h('div', { class: 'group-title' }, 'About'),
        h('p', {}, `QuickLot Trader ${this.version}`),
        h('p', { class: 'muted small' }, 'Indicators ported from your MT5 code: StochDivergence 2.10, DailyPivots 1.42 (with RoundNumberStep), CandleCountdown 1.00, PairStrengthSpread 1.30 and CurrencyStrengthMatrix 2.80; lot sizing from QuickLot Panel 1.10 (Position Sizer 3.16c).'),
        h('p', { class: 'muted small' }, 'Charts by TradingView Lightweight Charts™ (Apache License 2.0), © TradingView, Inc. — tradingview.com. Prices and trading through the cTrader Open API by Spotware.')),
    );
    this.renderAccount();
  }

  renderAccount() {
    if (!this.accountBox) return;
    const s = this.session;
    const a = s.accountSummary();
    const demos = s.accounts.filter((x) => !x.isLive);
    clear(this.accountBox,
      h('div', { class: 'group-title' }, 'Account'),
      s.account ? h('p', {}, h('b', {}, s.mode === 'live' ? 'Live practice account' : s.practice ? 'Practice account' : `Demo ${s.account.traderLogin ?? ''}`),
        s.practice ? '' : ` · ${s.account.brokerTitleShort || s.trader?.brokerName || ''}`) : h('p', { class: 'muted' }, 'Not connected'),
      a ? h('p', { class: 'muted' }, `Balance ${fmtMoney(a.balance)} ${a.ccy}${s.trader?.leverage ? ` · leverage 1:${s.trader.leverage}` : ''}`) : null,
      demos.length > 1 ? h('label', { class: 'field inline' }, h('span', {}, 'Demo account'),
        selectBox(demos.map((d) => ({ value: d.ctidTraderAccountId, label: `${d.traderLogin} · ${d.brokerTitleShort || ''}` })), s.accountId, (id) => s.switchAccount(Number(id)).catch((e) => toast(e.message, 'error')))) : null,
      s.accounts.some((x) => x.isLive) ? h('p', { class: 'muted small' }, 'Live accounts are hidden: this app trades demo accounts only.') : null,
      h('button', { class: 'btn wide', onclick: () => this.onLogout() }, s.practice ? 'Leave practice mode' : 'Log out / change connection'));
  }

  async resetPractice() {
    if (!(await confirmBox('Reset practice account', 'Close every practice trade and set the balance back to 10,000 USD?', 'Reset', 'danger'))) return;
    const mode = this.session.mode;
    currentPracticeServer(mode)?.reset();
    await this.session.start(mode, this.session.auth);
    toast('Practice account reset', 'ok');
  }
}
