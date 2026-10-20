// First screen: connect a cTrader demo account through Spotware's Open API log-in, or start
// practice mode with simulated prices.

import { h, clear, setText, toast } from './dom.js';
import { bridge, native } from './bridge.js';
import { AUTH_URL } from '../ctrader/protocol.js';
import { loadAuth, saveAuth } from '../core/session.js';
import { store } from '../core/util.js';

export const DEFAULT_REDIRECT = 'https://localhost/quicklot-trader';
export const OANDA_KEY = 'ql.oanda';

export class ConnectView {
  /** onConnect(mode, auth) starts the session; it rejects with an Error to show. */
  constructor(root, { onConnect }) {
    this.root = root;
    this.onConnect = onConnect;
    this.build();
    native.onAuthResult = (r) => this.onAuthResult(r);
    native.onTokenResult = (r) => this.onTokenResult(r);
  }

  build() {
    const auth = loadAuth();
    const cfg = bridge.config();
    this.idIn = h('input', { class: 'text', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: auth.clientId || cfg.clientId || '' });
    this.secretIn = h('input', { class: 'text', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: auth.clientSecret || cfg.clientSecret || '' });
    this.redirectIn = h('input', { class: 'text', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: auth.redirectUri || DEFAULT_REDIRECT });
    this.status = h('div', { class: 'status-line' });
    this.loginBtn = h('button', { class: 'btn primary wide', onclick: () => this.login() }, 'Log in with cTrader');
    this.tokenIn = h('input', { class: 'text', type: 'password', placeholder: 'access token', autocomplete: 'off' });
    this.refreshIn = h('input', { class: 'text', type: 'password', placeholder: 'refresh token', autocomplete: 'off' });
    this.oandaIn = h('input', { class: 'text', type: 'password', placeholder: 'OANDA API token', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: store.get(OANDA_KEY, '') });
    this.liveStatus = h('div', { class: 'status-line' });

    clear(this.root, h('div', { class: 'connect' },
      h('h1', {}, 'QuickLot Trader'),
      h('p', { class: 'muted' }, 'Your cTrader demo account with the QuickLot order card, your MT5 template indicators and currency strength.'),

      h('div', { class: 'card' },
        h('h2', {}, 'Connect a cTrader demo account'),
        h('ol', { class: 'steps' },
          h('li', {}, 'Spotware must have approved your app at openapi.ctrader.com.'),
          h('li', {}, 'In that app\'s settings, add exactly this Redirect URI:'),
        ),
        h('label', { class: 'field' }, h('span', {}, 'Redirect URI'), this.redirectIn),
        h('label', { class: 'field' }, h('span', {}, 'Client ID'), this.idIn),
        h('label', { class: 'field' }, h('span', {}, 'Client secret'), this.secretIn),
        this.loginBtn,
        bridge.available ? null : h('p', { class: 'warn small' }, 'The cTrader log-in window only works in the Android app. In a browser, use practice mode.'),
        this.status,
        h('details', { class: 'advanced' },
          h('summary', {}, 'I already have an access token'),
          h('p', { class: 'muted small' }, 'From the Playground on openapi.ctrader.com. Client ID and secret above are still needed.'),
          this.tokenIn, this.refreshIn,
          h('button', { class: 'btn wide', onclick: () => this.useToken() }, 'Connect with this token'))),

      h('div', { class: 'card' },
        h('h2', {}, 'Practice with live prices'),
        h('p', { class: 'muted' }, 'Real market prices, with raw-account spreads and a commission you set (More → Live practice). Trades are simulated in the app, on a 10,000 USD practice account. The prices come from a free OANDA demo account; OANDA\'s own spreads are not used.'),
        h('ol', { class: 'steps' },
          h('li', {}, 'Open a free demo account at oanda.com. You only use it for the prices.'),
          h('li', {}, 'Logged in at oanda.com, open your account menu → Manage API Access → Generate, and copy the token.'),
          h('li', {}, 'Paste it here:')),
        this.oandaIn,
        h('button', { class: 'btn primary wide', onclick: () => this.livePractice() }, 'Start live practice'),
        this.liveStatus),

      h('div', { class: 'card' },
        h('h2', {}, 'Practice first'),
        h('p', { class: 'muted' }, 'Simulated prices for the 28 pairs, gold, oil and two indices, and a 10,000 USD practice account. Nothing is sent to cTrader. Use it to try the app while Spotware reviews yours.'),
        h('button', { class: 'btn wide', onclick: () => this.practice() }, 'Start practice mode'))));
  }

  async livePractice() {
    const oandaToken = this.oandaIn.value.trim();
    if (!oandaToken) { this.setLiveStatus('Paste the OANDA API token first.', 'error'); return; }
    store.set(OANDA_KEY, oandaToken);
    this.setLiveStatus('Connecting to the live price feed…');
    try {
      await this.onConnect('live', { oandaToken });
      this.setLiveStatus('');
    } catch (e) {
      this.setLiveStatus(e.message, 'error');
    }
  }

  setLiveStatus(text, kind = '') {
    setText(this.liveStatus, text);
    this.liveStatus.className = `status-line ${kind}`;
  }

  setStatus(text, kind = '') {
    setText(this.status, text);
    this.status.className = `status-line ${kind}`;
  }

  fields() {
    return {
      clientId: this.idIn.value.trim(),
      clientSecret: this.secretIn.value.trim(),
      redirectUri: this.redirectIn.value.trim() || DEFAULT_REDIRECT,
    };
  }

  login() {
    const f = this.fields();
    if (!f.clientId || !f.clientSecret) { this.setStatus('Paste the Client ID and Client secret from your app on openapi.ctrader.com first.', 'error'); return; }
    if (!bridge.available) { this.setStatus('The cTrader log-in only works inside the Android app.', 'error'); return; }
    saveAuth({ ...loadAuth(), ...f });
    const url = `${AUTH_URL}?client_id=${encodeURIComponent(f.clientId)}&redirect_uri=${encodeURIComponent(f.redirectUri)}&scope=trading&product=web`;
    this.setStatus('Opening the cTrader log-in…');
    bridge.startLogin(url, f.redirectUri);
  }

  onAuthResult(r) {
    if (!r?.code) {
      this.setStatus(r?.error === 'cancelled' ? 'Log-in cancelled.' : `Log-in failed: ${r?.error || 'no code'}`, r?.error === 'cancelled' ? '' : 'error');
      return;
    }
    const f = this.fields();
    this.setStatus('Getting access from cTrader…');
    bridge.exchangeCode(r.code, f.redirectUri, f.clientId, f.clientSecret);
  }

  async onTokenResult(r) {
    let body = null;
    try { body = r?.body ? JSON.parse(r.body) : null; } catch { /* not JSON */ }
    if (!body?.accessToken) {
      const why = body?.description || body?.errorCode || r?.error || `HTTP ${r?.status}`;
      this.setStatus(`cTrader refused the log-in: ${why}. Check the Client ID / secret and that the Redirect URI is added to your app.`, 'error');
      return;
    }
    const auth = {
      ...loadAuth(), ...this.fields(),
      accessToken: body.accessToken, refreshToken: body.refreshToken,
      expiresAt: Math.floor(Date.now() / 1000) + Number(body.expiresIn || 2628000),
    };
    saveAuth(auth);
    await this.connect('api', auth);
  }

  async useToken() {
    const f = this.fields();
    const accessToken = this.tokenIn.value.trim();
    if (!f.clientId || !f.clientSecret || !accessToken) { this.setStatus('Client ID, secret and access token are needed.', 'error'); return; }
    const auth = { ...loadAuth(), ...f, accessToken, refreshToken: this.refreshIn.value.trim() || loadAuth().refreshToken, expiresAt: Math.floor(Date.now() / 1000) + 20 * 86400 };
    saveAuth(auth);
    await this.connect('api', auth);
  }

  async practice() {
    await this.connect('practice', {});
  }

  async connect(mode, auth) {
    this.setStatus(mode === 'practice' ? 'Starting practice mode…' : 'Connecting to your demo account…');
    try {
      await this.onConnect(mode, auth);
      this.setStatus('');
    } catch (e) {
      this.setStatus(e.message, 'error');
      toast(e.message, 'error', 5000);
    }
  }
}
