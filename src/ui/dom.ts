// Tiny DOM helpers shared by the views.

type Attr = string | number | boolean | ((e: Event) => void) | undefined | null;
export type Attrs = Record<string, Attr>;
type Kid = Node | string | number | null | undefined | false | Kid[];

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = String(v);
    else if (k === 'value') (el as unknown as HTMLInputElement).value = String(v);
    else if (k === 'checked') (el as unknown as HTMLInputElement).checked = Boolean(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, kids);
  return el;
}

function append(el: Node, kids: Kid[]) {
  for (const kid of kids) {
    if (kid === null || kid === undefined || kid === false) continue;
    if (Array.isArray(kid)) append(el, kid);
    else el.appendChild(typeof kid === 'object' ? kid : document.createTextNode(String(kid)));
  }
}

export const svgNS = 'http://www.w3.org/2000/svg';
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...kids: (Node | string)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const kid of kids) el.append(kid);
  return el;
}

/* ---------- toast ---------- */

export function toast(msg: string, action?: { label: string; fn: () => void }, ms = action ? 5000 : 2500) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const el = h('div', { class: 'toast', role: 'status' }, h('span', {}, msg),
    action ? h('button', { class: 'ghost', onClick: () => { action.fn(); el.remove(); } }, action.label) : null);
  document.body.append(el);
  setTimeout(() => el.remove(), ms);
}

/* ---------- bottom sheet ---------- */

export interface Sheet { el: HTMLElement; body: HTMLElement; close: () => void }

/** Opens a modal bottom sheet. Escape, the ✕ button or tapping outside closes it. */
export function sheet(title: string, onClose?: () => void): Sheet {
  const body = h('div', { class: 'sheet-body' });
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && document.querySelector('.overlay:last-of-type') === overlay) close(); };
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheet-head' }, h('h2', {}, title), h('button', { class: 'ghost', 'aria-label': '閉じる', onClick: close }, '✕')),
    body);
  const overlay = h('div', { class: 'overlay', onClick: (e: Event) => { if (e.target === overlay) close(); } }, panel);
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  return { el: panel, body, close };
}

export function confirmSheet(message: string, okLabel: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const sh = sheet('確認', () => { if (!done) resolve(false); });
    sh.body.append(h('p', {}, message), h('div', { class: 'bar end' },
      h('button', { onClick: () => sh.close() }, 'キャンセル'),
      h('button', { class: danger ? 'primary danger-bg' : 'primary', onClick: () => { done = true; resolve(true); sh.close(); } }, okLabel)));
  });
}

/** A labelled field. */
export const field = (label: string, input: HTMLElement, cls = '') => h('label', { class: cls }, label, input);

export function numInput(value: number | null, attrs: Attrs = {}): HTMLInputElement {
  return h('input', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, value: value ?? '', ...attrs });
}

export const parseNum = (v: string): number | null => {
  const n = Number(v.normalize('NFKC').replace(/[,¥￥\s]/g, ''));
  return v.trim() === '' || !Number.isFinite(n) ? null : n;
};

export function datalist(id: string, options: string[]): HTMLDataListElement {
  return h('datalist', { id }, options.map((o) => h('option', { value: o })));
}

/** replaceChildren / append that skip null, false and nested arrays like h() does. */
export function fill(el: Element, ...kids: Kid[]) { el.replaceChildren(); append(el, kids); }
export function add(el: Element, ...kids: Kid[]) { append(el, kids); }
