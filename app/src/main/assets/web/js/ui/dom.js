// DOM helpers, icons, bottom sheets, dialogs and toasts. Sheets and dialogs sit on a back
// stack so the phone's back button closes the top one first.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

export function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

const ICONS = {
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  list: 'M4 6h16M4 12h16M4 18h16',
  bars: 'M5 20V10M12 20V4M19 20v-7',
  wallet: 'M3 7h15a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H3zM3 7l2-3h11l2 3M16 14h2',
  more: 'M12 6h.01M12 12h.01M12 18h.01',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z',
  down: 'M6 9l6 6 6-6',
  up: 'M18 15l-6-6-6 6',
  close: 'M18 6L6 18M6 6l12 12',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
  search: 'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM21 21l-4.3-4.3',
  reset: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5',
  target: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 2v3M12 19v3M2 12h3M19 12h3M12 12h.01',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.1 3.9M6.6 6.6A17 17 0 0 0 2 12s3.5 6 10 6a9.6 9.6 0 0 0 4.2-.9M9.9 9.9a3 3 0 0 0 4.2 4.2',
};

export function icon(name, size = 22) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name] || '');
  svg.append(path);
  return svg;
}

// ---- back stack -----------------------------------------------------------------------------

const backStack = [];

export function pushBack(fn) {
  backStack.push(fn);
  return () => {
    const i = backStack.lastIndexOf(fn);
    if (i >= 0) backStack.splice(i, 1);
  };
}

/** Closes the top sheet / dialog. false when there was nothing to close. */
export function popBack() {
  const fn = backStack.pop();
  if (!fn) return false;
  fn();
  return true;
}

function overlayRoot() {
  return document.getElementById('overlays');
}

// ---- bottom sheet ---------------------------------------------------------------------------

/** Slides a sheet up from the bottom. Returns { el, body, close }. */
export function sheet(title, { onClose, tall = false } = {}) {
  const body = h('div', { class: 'sheet-body' });
  const panel = h('div', { class: `sheet${tall ? ' tall' : ''}`, role: 'dialog' },
    h('div', { class: 'sheet-head' },
      h('div', { class: 'sheet-title' }, title),
      h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => close() }, icon('close'))),
    body);
  const scrim = h('div', { class: 'scrim', onclick: (e) => { if (e.target === scrim) close(); } }, panel);
  overlayRoot().append(scrim);
  requestAnimationFrame(() => scrim.classList.add('open'));
  let closed = false;
  const unBack = pushBack(() => close(true));
  function close(fromBack) {
    if (closed) return;
    closed = true;
    if (!fromBack) unBack();
    scrim.classList.remove('open');
    setTimeout(() => scrim.remove(), 180);
    onClose?.();
  }
  return { el: panel, body, close: () => close() };
}

// ---- dialogs --------------------------------------------------------------------------------

/**
 * Modal dialog. actions: [{ label, value, kind: 'primary'|'danger'|'' }]. Resolves with the
 * chosen value, or null when dismissed.
 */
export function dialog({ title, body, actions = [{ label: 'OK', value: true, kind: 'primary' }], dismissValue = null }) {
  return new Promise((resolve) => {
    const content = typeof body === 'string' ? h('p', {}, body) : body;
    const buttons = actions.map((a) => h('button', { class: `btn ${a.kind || ''}`, onclick: () => done(a.value) }, a.label));
    const box = h('div', { class: 'dialog', role: 'alertdialog' },
      title ? h('div', { class: 'dialog-title' }, title) : null,
      h('div', { class: 'dialog-body' }, content),
      h('div', { class: 'dialog-actions' }, buttons));
    const scrim = h('div', { class: 'scrim center', onclick: (e) => { if (e.target === scrim) done(dismissValue); } }, box);
    overlayRoot().append(scrim);
    requestAnimationFrame(() => scrim.classList.add('open'));
    let finished = false;
    const unBack = pushBack(() => done(dismissValue, true));
    function done(value, fromBack) {
      if (finished) return;
      finished = true;
      if (!fromBack) unBack();
      scrim.classList.remove('open');
      setTimeout(() => scrim.remove(), 150);
      resolve(value);
    }
  });
}

export const alertBox = (title, text) => dialog({ title, body: text });

export function confirmBox(title, text, okLabel = 'OK', kind = 'primary') {
  return dialog({ title, body: text, actions: [{ label: 'Cancel', value: false }, { label: okLabel, value: true, kind }], dismissValue: false });
}

// ---- toasts ---------------------------------------------------------------------------------

export function toast(text, kind = '', ms = 2600) {
  const root = document.getElementById('toasts');
  const el = h('div', { class: `toast ${kind}` }, text);
  root.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 250);
  }, ms);
}

// ---- form bits ------------------------------------------------------------------------------

export function numberInput({ value = '', placeholder = '', step = 'any', onInput, onChange, cls = '' }) {
  const el = h('input', { class: `num ${cls}`, type: 'text', inputmode: 'decimal', value, placeholder, step, autocomplete: 'off' });
  if (onInput) el.addEventListener('input', () => onInput(el.value));
  if (onChange) el.addEventListener('change', () => onChange(el.value));
  el.addEventListener('focus', () => el.select());
  return el;
}

export function toggle(label, checked, onChange, hint) {
  const input = h('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'toggle-row' },
    h('span', { class: 'toggle-text' }, label, hint ? h('small', {}, hint) : null),
    h('span', { class: 'switch' }, input, h('span', { class: 'slider' })));
}

export function segmented(options, value, onChange) {
  const wrap = h('div', { class: 'seg' });
  const render = (v) => {
    clear(wrap, options.map((o) => h('button', {
      class: `seg-btn${o.value === v ? ' on' : ''}`,
      onclick: () => { render(o.value); onChange(o.value); },
    }, o.label)));
  };
  render(value);
  return wrap;
}

export function selectBox(options, value, onChange) {
  const el = h('select', { class: 'select' }, options.map((o) => {
    const opt = h('option', { value: o.value }, o.label);
    if (String(o.value) === String(value)) opt.selected = true;
    return opt;
  }));
  el.addEventListener('change', () => onChange(el.value));
  return el;
}
