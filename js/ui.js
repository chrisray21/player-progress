// Small helpers for building screens. Text always goes in as text, never as HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter(c => c != null && c !== false));
  return el;
}

let toastTimer;
export function toast(message, kind = '') {
  const el = document.getElementById('toast');
  // An open dialog sits above the page, so the message has to live inside it to be seen.
  (document.querySelector('dialog[open]') || document.body).append(el);
  el.textContent = message;
  el.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, kind === 'bad' ? 7000 : 3500);
}

export function dialog(title, body, { onclose } = {}) {
  const d = h('dialog', { 'aria-label': title });
  const close = () => d.close();
  d.append(h('div', { class: 'dialog-head' }, h('h2', {}, title), h('button', { type: 'button', class: 'plain', onclick: close }, 'Close')));
  d.append(...[body(close)].flat());
  d.addEventListener('close', () => {
    const t = d.querySelector('#toast');
    if (t) (document.querySelector('dialog[open]') || document.body).append(t); // keep it visible over the next dialog
    d.remove();
    onclose?.();
  });
  document.body.append(d);
  d.showModal();
  return d;
}

export function confirmDialog(title, message, action, run) {
  dialog(title, close => [
    h('p', {}, message),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'danger', onclick: () => { close(); run(); } }, action),
      h('button', { type: 'button', onclick: close }, 'Cancel')),
  ]);
}

let n = 0;
export function field(label, input, hint) {
  const id = input.id || (input.id = `f${++n}`);
  if (hint) input.setAttribute('aria-describedby', `${id}h`);
  return h('div', { class: 'field' }, h('label', { for: id }, label), input, hint && h('p', { class: 'hint', id: `${id}h` }, hint));
}

export function select(options, value, props = {}) {
  const el = h('select', props, options.map(([v, text]) => h('option', { value: v }, text)));
  el.value = value;
  return el;
}

/** Reads "2.15" or "2,15"; null when blank, NaN when not a number. */
export function readNumber(input) {
  const s = input.value.trim().replace(',', '.');
  return s === '' ? null : /^-?\d*\.?\d+$|^-?\d+\.$/.test(s) ? Number(s) : NaN;
}

export function saveFile(name, content, type) {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const asDate = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
export const shortDate = iso => asDate(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export const longDate = iso => asDate(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
