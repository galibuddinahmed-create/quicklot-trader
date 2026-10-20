// Timeframe picker: all 21 MT5 timeframes in a grid. Tap one to open it; the pin chooses which
// ones sit in the chart's top row.

import { h, clear, sheet, icon, toast } from './dom.js';
import { TIMEFRAMES } from '../core/time.js';

const GROUPS = [
  ['Minutes', ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M10', 'M12', 'M15', 'M20', 'M30']],
  ['Hours', ['H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'H12']],
  ['Days and longer', ['D1', 'W1', 'MN1']],
];

/** Pinned timeframes in MT5 order. */
export function pinnedTimeframes(settings) {
  const pins = new Set(settings.v.tfBar);
  return TIMEFRAMES.map((t) => t.id).filter((id) => pins.has(id));
}

export function openTimeframePicker({ settings, current, onPick }) {
  const sh = sheet('Timeframe');
  const body = h('div', { class: 'tf-picker' });
  const render = () => {
    const pins = new Set(settings.v.tfBar);
    clear(body,
      GROUPS.map(([title, ids]) => [
        h('div', { class: 'section' }, title),
        h('div', { class: 'tf-grid' }, ids.map((id) => h('div', { class: `tf-tile${id === current ? ' on' : ''}` },
          h('button', { class: 'tf-pick', onclick: () => { sh.close(); onPick(id); } }, id),
          h('button', {
            class: `tf-pin${pins.has(id) ? ' on' : ''}`, 'aria-label': pins.has(id) ? `Unpin ${id}` : `Pin ${id}`,
            onclick: () => {
              if (pins.has(id) && pins.size <= 1) { toast('Keep at least one timeframe pinned'); return; }
              settings.update((v) => { v.tfBar = pins.has(id) ? v.tfBar.filter((x) => x !== id) : [...v.tfBar, id]; });
              render();
            },
          }, icon('pin', 14))))),
      ]),
      h('p', { class: 'muted small' }, 'Tap a timeframe to open it. The pin puts it in the row above the chart. M3, M6, M12, M20, H2-H12 and D1 are built from smaller candles on the broker clock (New York close), like MT5.'));
  };
  render();
  sh.body.append(body);
}
