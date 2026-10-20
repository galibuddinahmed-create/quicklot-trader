// Watchlist: favourites with live prices, and every symbol of the broker (search, star to add).
// Also provides the symbol picker sheet used by the chart.

import { h, clear, setText, icon, sheet } from './dom.js';
import { fmt, fmtSigned, plainSymbol } from '../core/util.js';

export class WatchView {
  constructor(root, { session, settings, openChart }) {
    this.session = session;
    this.settings = settings;
    this.openChart = openChart;
    this.root = root;
    this.query = '';
    this.cells = new Map();
    this.build();
    session.on('ready', () => this.render());
    session.on('quote', (q) => this.onQuote(q));
    settings.on('change', () => { if (this.favKey !== this.settings.v.favorites.join()) this.render(); });
  }

  build() {
    this.search = h('input', { class: 'text search', type: 'search', placeholder: 'Search symbols' });
    this.search.addEventListener('input', () => { this.query = this.search.value; this.render(); });
    this.list = h('div', { class: 'list' });
    this.root.append(h('div', { class: 'screen-pad' }, h('div', { class: 'search-wrap' }, icon('search', 18), this.search), this.list));
  }

  favorites() {
    return this.settings.v.favorites.map((n) => this.session.symbolByName(n)).filter(Boolean);
  }

  isFav(sym) { return this.settings.v.favorites.some((n) => plainSymbol(n) === sym.plain); }

  toggleFav(sym) {
    this.settings.update((v) => {
      if (this.isFav(sym)) v.favorites = v.favorites.filter((n) => plainSymbol(n) !== sym.plain);
      else v.favorites = [...v.favorites, sym.name];
    });
    this.render();
  }

  render() {
    if (!this.session.symbols.size) { clear(this.list, h('div', { class: 'empty' }, 'Not connected')); return; }
    this.favKey = this.settings.v.favorites.join();
    this.cells.clear();
    const favs = this.favorites();
    this.session.watch('watchlist', favs.map((s) => s.id));
    const q = plainSymbol(this.query);
    const out = [];
    if (!q) {
      out.push(h('div', { class: 'section' }, 'Favourites'));
      if (!favs.length) out.push(h('div', { class: 'empty' }, 'Tap ☆ on a symbol below to add it here'));
      for (const s of favs) out.push(this.row(s, true));
    }
    const all = [...this.session.symbols.values()]
      .filter((s) => !q || s.plain.includes(q) || s.description.toUpperCase().includes(this.query.toUpperCase()))
      .sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.sort - b.sort || a.name.localeCompare(b.name));
    let cat = null;
    for (const s of all.slice(0, q ? 200 : 600)) {
      if (s.category !== cat) { cat = s.category; out.push(h('div', { class: 'section' }, cat || 'Other')); }
      out.push(this.row(s, false));
    }
    clear(this.list, out);
    for (const s of favs) { const qt = this.session.quote(s.id); if (qt) this.onQuote({ symbolId: s.id, ...qt }); }
  }

  row(sym, live) {
    const star = h('button', { class: `icon-btn star${this.isFav(sym) ? ' on' : ''}`, 'aria-label': 'Favourite', onclick: (e) => { e.stopPropagation(); this.toggleFav(sym); } }, icon('star', 18));
    const bid = h('span', { class: 'px' }, live ? '--' : '');
    const ask = h('span', { class: 'px' }, '');
    const chg = h('span', { class: 'chg' }, '');
    if (live) this.cells.set(sym.id, { bid, ask, chg, sym });
    return h('div', { class: 'row sym', onclick: () => this.openChart(sym) },
      star,
      h('div', { class: 'sym-name' }, h('b', {}, sym.name), h('small', {}, sym.description && sym.description !== sym.name ? sym.description : sym.category)),
      live ? h('div', { class: 'quote' }, h('div', {}, bid, ' ', ask), chg) : h('span', { class: 'muted small' }, '›'));
  }

  onQuote(q) {
    const c = this.cells.get(q.symbolId);
    if (!c) return;
    const d = this.session.digits(c.sym);
    if (q.bid > 0) setText(c.bid, q.bid.toFixed(d));
    if (q.ask > 0) setText(c.ask, q.ask.toFixed(d));
    if (q.sessionClose > 0 && q.bid > 0) {
      const pct = ((q.bid - q.sessionClose) / q.sessionClose) * 100;
      setText(c.chg, `${fmtSigned(pct, 2)}%`);
      c.chg.className = `chg ${pct > 0 ? 'pos' : pct < 0 ? 'neg' : ''}`;
    } else if (q.bid > 0 && q.ask > 0) {
      setText(c.chg, `spread ${fmt((q.ask - q.bid) / this.session.pipSize(c.sym), 1)}`);
    }
  }
}

/** Bottom sheet to pick a symbol: favourites first, then search over everything. */
export function pickSymbol(session, settings, onPick) {
  const sh = sheet('Choose symbol', { tall: true });
  const input = h('input', { class: 'text search', type: 'search', placeholder: 'Search, e.g. GBPJPY or gold' });
  const list = h('div', { class: 'list' });
  const render = () => {
    const q = plainSymbol(input.value);
    const favs = settings.v.favorites.map((n) => session.symbolByName(n)).filter(Boolean);
    const pool = q
      ? [...session.symbols.values()].filter((s) => s.plain.includes(q) || s.description.toUpperCase().includes(input.value.toUpperCase())).slice(0, 150)
      : favs.concat([...session.symbols.values()].filter((s) => !favs.includes(s)).sort((a, b) => a.sort - b.sort).slice(0, 300));
    clear(list, pool.map((s) => h('div', { class: 'row sym', onclick: () => { sh.close(); onPick(s); } },
      h('div', { class: 'sym-name' }, h('b', {}, s.name), h('small', {}, s.description && s.description !== s.name ? s.description : s.category)),
      favs.includes(s) ? h('span', { class: 'star on' }, icon('star', 16)) : null)));
  };
  input.addEventListener('input', render);
  sh.body.append(h('div', { class: 'search-wrap' }, icon('search', 18), input), list);
  render();
}
