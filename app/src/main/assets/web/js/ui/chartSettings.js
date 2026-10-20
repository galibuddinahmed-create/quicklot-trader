// Chart settings sheet: switch the template's indicators on / off and change their inputs.

import { h, sheet, toggle, numberInput, selectBox, clear } from './dom.js';
import { parseNum } from '../core/util.js';

const MA_METHODS = [{ value: 'ema', label: 'EMA' }, { value: 'sma', label: 'SMA' }, { value: 'smma', label: 'SMMA' }, { value: 'lwma', label: 'LWMA' }];
const MA_COLORS = [{ value: '#FFA500', label: 'Orange' }, { value: '#FFFF00', label: 'Yellow' }, { value: '#FF66CC', label: 'Pink' }, { value: '#7FDBFF', label: 'Light blue' }, { value: '#FFFFFF', label: 'White' }];

export function openChartSettings({ settings, chart }) {
  const sh = sheet('Chart indicators', { tall: true });
  const v = settings.v;
  const set = (fn) => settings.update(fn);
  const num = (value, apply, min = 1) => numberInput({ value: String(value), cls: 'small', onChange: (t) => {
    const x = parseNum(t);
    if (x >= min) set((s) => apply(s, x));
  } });
  const group = (title, ...rows) => h('div', { class: 'card group' }, h('div', { class: 'group-title' }, title), rows);
  const pair = (label, input) => h('label', { class: 'field inline' }, h('span', {}, label), input);

  const masBox = h('div');
  const renderMas = () => {
    clear(masBox, settings.v.ind.mas.map((m, i) => h('div', { class: 'ma-row' },
      num(m.period, (s, x) => { s.ind.mas[i].period = Math.round(x); }),
      selectBox(MA_METHODS, m.method, (x) => set((s) => { s.ind.mas[i].method = x; })),
      selectBox(MA_COLORS, m.color, (x) => set((s) => { s.ind.mas[i].color = x; })),
      h('button', { class: 'chip danger', onclick: () => { set((s) => { s.ind.mas.splice(i, 1); }); renderMas(); } }, 'Remove'))),
    h('button', { class: 'chip', onclick: () => { set((s) => { s.ind.mas.push({ period: 50, method: 'ema', color: '#FFA500', width: 1 }); }); renderMas(); } }, '+ Add moving average'));
  };
  renderMas();

  const sym = chart.sym;
  const distIn = numberInput({
    value: sym && v.roundDist[sym.plain] ? String(v.roundDist[sym.plain]) : '',
    placeholder: chart.roundDistance() ? `auto ${chart.roundDistance()}` : 'auto',
    onChange: (t) => {
      const x = parseNum(t);
      if (!sym) return;
      set((s) => { if (x > 0) s.roundDist[sym.plain] = x; else delete s.roundDist[sym.plain]; });
    },
  });

  sh.body.append(
    group('Bollinger Bands',
      toggle('Show', v.ind.bb.on, (on) => set((s) => { s.ind.bb.on = on; })),
      pair('Period', num(v.ind.bb.period, (s, x) => { s.ind.bb.period = Math.round(x); }, 2)),
      pair('Deviation', num(v.ind.bb.dev, (s, x) => { s.ind.bb.dev = x; }, 0.1))),
    group('Moving average (template: EMA 200)',
      toggle('Show', v.ind.ema.on, (on) => set((s) => { s.ind.ema.on = on; })),
      pair('Period', num(v.ind.ema.period, (s, x) => { s.ind.ema.period = Math.round(x); })),
      pair('Type', selectBox(MA_METHODS, v.ind.ema.method, (x) => set((s) => { s.ind.ema.method = x; })))),
    group('More moving averages', masBox),
    group('Daily pivots',
      toggle('Show', v.ind.pivots.on, (on) => set((s) => { s.ind.pivots.on = on; })),
      pair('Type', selectBox([{ value: 'fib', label: 'Fibonacci' }, { value: 'standard', label: 'Standard (floor)' }], v.ind.pivots.mode, (x) => set((s) => { s.ind.pivots.mode = x; }))),
      toggle('R3 / S3', v.ind.pivots.level3, (on) => set((s) => { s.ind.pivots.level3 = on; })),
      toggle('Level names', v.ind.pivots.labels, (on) => set((s) => { s.ind.pivots.labels = on; })),
      toggle('Daily bias line', v.ind.pivots.bias, (on) => set((s) => { s.ind.pivots.bias = on; })),
      toggle("Yesterday's H / L / C", v.ind.pivots.yesterday, (on) => set((s) => { s.ind.pivots.yesterday = on; }))),
    group('Round numbers',
      toggle('Show', v.ind.round.on, (on) => set((s) => { s.ind.round.on = on; })),
      toggle('Include the 50 levels', v.ind.round.half, (on) => set((s) => { s.ind.round.half = on; })),
      toggle('Price labels', v.ind.round.labels, (on) => set((s) => { s.ind.round.labels = on; })),
      sym ? pair(`Lines every (${sym.name})`, distIn) : null,
      h('p', { class: 'muted small' }, 'Distance between neighbouring lines, in price (e.g. 0.005 on EURUSD, 500 on US30). Empty = automatic, sized to the daily range.')),
    group('Stochastic divergence (5, 3, 3)',
      toggle('Show', v.ind.stoch.on, (on) => set((s) => { s.ind.stoch.on = on; })),
      pair('%K', num(v.ind.stoch.K, (s, x) => { s.ind.stoch.K = Math.round(x); })),
      pair('%D', num(v.ind.stoch.D, (s, x) => { s.ind.stoch.D = Math.round(x); })),
      pair('Slowing', num(v.ind.stoch.S, (s, x) => { s.ind.stoch.S = Math.round(x); })),
      toggle('Lines on the price chart', v.ind.stoch.priceLines, (on) => set((s) => { s.ind.stoch.priceLines = on; })),
      toggle('Lines in the stochastic', v.ind.stoch.oscLines, (on) => set((s) => { s.ind.stoch.oscLines = on; }))),
    group('Candle countdown',
      toggle('Show', v.ind.countdown.on, (on) => set((s) => { s.ind.countdown.on = on; })),
      pair('Warning colour at (s)', num(v.ind.countdown.warnSec, (s, x) => { s.ind.countdown.warnSec = Math.round(x); }, 0))),
    group('Other',
      toggle('Keep the current price in the middle', v.centerPrice, (on) => { set((s) => { s.centerPrice = on; }); chart.resetView(); },
        'While the newest candle is on screen. The ⌖ button brings the price back any time.'),
      toggle('Pair strength panel', v.ind.pairStrength.on, (on) => set((s) => { s.ind.pairStrength.on = on; })),
      toggle('Ask price line', v.ind.askLine, (on) => set((s) => { s.ind.askLine = on; }))),
  );
}
