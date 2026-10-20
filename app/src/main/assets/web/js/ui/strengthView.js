// Strength screen: the phone layout of CurrencyStrengthMatrix 2.80 — 8 currencies ranked by
// strength with a diverging bar, the strongest-vs-weakest strip, and POTENTIAL TRADES with the
// PIVOT / ADX / STR / GAP columns. Tap a trade for its details and to open the chart.

import { h, clear, sheet, numberInput } from './dom.js';
import { fmt, fmtSigned, parseNum } from '../core/util.js';
import { CCY, rankOrder, strengthColor, STRENGTH_DEFAULTS } from '../ind/strength.js';

const PIVOT_COLORS = { 1: '#26D07C', 2: '#E6C85A', 3: '#F5A623' };
const STATE_WHY = {
  EARLY: `ADX rising, stretch <= ${STRENGTH_DEFAULTS.stretchEarly} ATR: move starting`,
  RUN: 'trending, mid-move',
  PULL: 'trending, price pulled back: possible re-entry',
  EXT: `stretched > ${STRENGTH_DEFAULTS.stretchMax} ATR from EMA${STRENGTH_DEFAULTS.extEma}: revert risk`,
  WAIT: 'ADX / EMA data still loading',
  RANGE: `ADX < ${STRENGTH_DEFAULTS.adxTrend}: no trend`,
};

export class StrengthView {
  constructor(root, { session, strength, settings, openChart }) {
    this.session = session;
    this.strength = strength;
    this.settings = settings;
    this.openChart = openChart;
    this.root = root;
    this.body = h('div', { class: 'screen-pad' });
    root.append(this.body);
    strength.on('update', () => { if (root.classList.contains('active')) this.render(); });
  }

  render() {
    const res = this.strength.result;
    const o = this.strength.options;
    const head = h('div', { class: 'cs-head' },
      h('div', {}, h('b', {}, 'CURRENCY STRENGTH'), h('small', {}, `H1+H4 · LR${o.roc} · volN`)),
      h('small', { class: res && !res.loading ? 'pos' : 'warn' }, res ? `${res.readyPairs}/${res.resolvedPairs}` : ''),
      h('button', { class: 'chip', onclick: () => this.settingsSheet() }, `gap ≥ ${fmt(o.minSpread, 2)}`));
    if (!res || res.loading) {
      clear(this.body, head, h('div', { class: 'empty' }, res ? `loading data… ${res.readyPairs}/${res.resolvedPairs} pairs` : 'Not connected'));
      return;
    }
    const { order, validCount } = rankOrder(res);
    const maxAbs = Math.max(0, ...res.strength.filter((_, i) => res.valid[i]).map(Math.abs));
    const rows = order.map((ci, rank) => {
      const v = res.strength[ci];
      if (!res.valid[ci]) return h('div', { class: 'cs-row dim' }, h('span', { class: 'cs-rank' }, '-'), h('span', { class: 'cs-ccy' }, CCY[ci]), h('span', { class: 'cs-val' }, '--'), h('span', {}));
      const color = strengthColor(v, maxAbs);
      const pct = maxAbs > 0 ? (Math.abs(v) / maxAbs) * 50 : 0;
      const bar = h('div', { class: 'cs-track' },
        h('div', { class: 'cs-axis' }),
        h('div', { class: 'cs-bar', style: { background: color, width: `${pct}%`, [v >= 0 ? 'left' : 'right']: '50%' } }));
      const edge = rank === 0 || rank === validCount - 1;
      return h('div', { class: 'cs-row' },
        h('span', { class: 'cs-rank' }, String(rank + 1)),
        h('span', { class: 'cs-ccy', style: edge ? { color, fontWeight: '700' } : {} }, CCY[ci]),
        h('span', { class: 'cs-val', style: { color } }, fmtSigned(v, 2)),
        bar);
    });

    let signal = null;
    if (validCount >= 2) {
      const strong = order[0], weak = order[validCount - 1];
      const spread = res.strength[strong] - res.strength[weak];
      const a = CCY[strong], b = CCY[weak];
      let action = 'LONG', pair = `${a}/${b}`;
      if (this.strength.available.has(a + b)) { action = 'BUY'; pair = a + b; }
      else if (this.strength.available.has(b + a)) { action = 'SELL'; pair = b + a; }
      const cls = action === 'BUY' ? 'pos' : action === 'SELL' ? 'neg' : 'muted';
      signal = h('div', { class: `cs-signal ${cls}`, onclick: () => this.open(pair) },
        h('b', {}, action), h('b', { class: 'txt' }, pair), h('span', { class: 'muted small' }, 'spread'), h('b', { class: 'txt' }, fmt(spread, 2)));
    }

    const trades = this.strength.rows;
    const list = trades.length
      ? trades.map((r) => {
        const pc = PIVOT_COLORS[r.pivLevel] || '#525666';
        const piv = r.pivLevel < 0 ? '--' : r.pivLevel === 0 ? '—' : `${r.dir >= 0 ? 'R' : 'S'}${r.pivLevel}`;
        const sx = r.stretch > o.stretchMax ? 'warn' : r.stretch < -0.3 ? 'cyan' : '';
        return h('div', { class: 'pt-row', onclick: () => this.details(r) },
          h('span', { class: 'pt-mark', style: { background: pc } }),
          h('span', { class: 'pt-pair' }, r.pair),
          h('span', { class: r.dir >= 0 ? 'pos' : 'neg' }, r.dir >= 0 ? '↑' : '↓'),
          h('b', { style: { color: pc } }, piv),
          h('span', { class: r.ready && r.adx >= o.adxTrend ? '' : 'muted' }, r.ready ? fmt(r.adx, 0) : '--'),
          h('span', { class: r.ready ? sx : 'muted' }, r.ready ? fmtSigned(r.stretch, 1) : '--'),
          h('span', { style: { color: strengthColor(r.gap, maxAbs * 2) } }, fmt(r.gap, 2)));
      })
      : [h('div', { class: 'empty' }, `none with gap ≥ ${fmt(o.minSpread, 2)}`)];

    clear(this.body, head,
      h('div', { class: 'card cs' }, h('div', { class: 'cs-cols muted small' }, h('span', {}, '#'), h('span', {}, 'CCY'), h('span', {}, 'VALUE'), h('span', { class: 'cs-ws' }, h('span', {}, 'WEAK'), h('span', {}, 'STRONG'))), rows, signal),
      h('div', { class: 'section' }, `POTENTIAL TRADES · ${trades.length} pairs · H1`),
      h('div', { class: 'card pt' },
        h('div', { class: 'pt-row head muted small' }, h('span', {}), h('span', {}, 'PAIR'), h('span', {}), h('span', {}, 'PIVOT'), h('span', {}, 'ADX'), h('span', {}, 'STR'), h('span', {}, 'GAP')),
        list),
      h('p', { class: 'muted small' }, 'PIVOT: furthest daily Fibonacci level reached today in the trade direction (R for buys, S for sells). ADX(14) and STR (distance from EMA50 in ATRs) on H1. Tap a row for details.'));
  }

  open(pairName) {
    const sym = this.session.findPair(pairName);
    if (sym) this.openChart(sym);
  }

  details(r) {
    const sym = this.session.findPair(r.pair);
    const d = sym ? this.session.digits(sym) : 5;
    const side = r.dir >= 0 ? 'R' : 'S';
    const pivText = r.pivLevel < 0 || !r.piv ? 'Pivots: daily data still loading'
      : `Today's ${r.dir >= 0 ? 'high' : 'low'} ${r.piv.extreme.toFixed(d)} ${r.pivLevel > 0 ? `hit ${side}${r.pivLevel}` : `has not reached ${side}1`} (PP ${r.piv.pp.toFixed(d)}, ${side}1 ${r.piv.lv[0].toFixed(d)}, ${side}2 ${r.piv.lv[1].toFixed(d)}, ${side}3 ${r.piv.lv[2].toFixed(d)})`;
    const sh = sheet(`${r.dir >= 0 ? 'BUY' : 'SELL'} ${r.pair}`);
    sh.body.append(h('div', { class: 'form' },
      h('p', {}, h('b', {}, `Move: ${r.state}`), ` - ${STATE_WHY[r.state] || ''}`),
      h('p', {}, `ADX ${r.ready ? fmt(r.adx, 0) : '--'} · stretch ${r.ready ? fmtSigned(r.stretch, 1) : '--'} ATR · gap ${fmt(r.gap, 2)}`),
      h('p', {}, pivText),
      h('button', { class: 'btn primary wide', onclick: () => { sh.close(); this.open(r.pair); } }, `Open ${r.pair} chart`)));
  }

  settingsSheet() {
    const sh = sheet('Strength settings');
    const gap = numberInput({ value: String(this.settings.v.strength.minSpread), onChange: (t) => {
      const v = parseNum(t);
      if (v >= 0) this.settings.update((s) => { s.strength.minSpread = v; });
    } });
    sh.body.append(h('div', { class: 'form' },
      h('label', { class: 'field' }, h('span', {}, 'Potential trade: minimum strength gap'), gap),
      h('p', { class: 'muted small' }, 'Same engine and defaults as CurrencyStrengthMatrix / PairStrengthSpread: 14-bar log return, ATR-normalized, H1 blended 65/35 with H4, z-scored, EMA 3.')));
  }
}
