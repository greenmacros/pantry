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

/* ---------- on-screen keyboard ---------- */

/** Enter that submits, as opposed to Enter that confirms a Japanese conversion (Safari reports that as keyCode 229). */
export const isSubmitKey = (e: KeyboardEvent) => e.key === 'Enter' && !e.isComposing && e.keyCode !== 229;

/**
 * The iPhone keyboard covers the page without resizing it, so anything fixed to the bottom ends up behind it.
 * Calls fn with the visible area's offset and height, now and on every change. Returns a function that stops it.
 */
function watchVisibleArea(fn: (top: number, height: number) => void): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  const run = () => { if (vv.scale <= 1.01) fn(Math.max(0, vv.offsetTop), vv.height); }; // pinch-zoomed: leave it alone
  vv.addEventListener('resize', run);
  vv.addEventListener('scroll', run);
  queueMicrotask(run); // once the caller has put its element on the page
  return () => { vv.removeEventListener('resize', run); vv.removeEventListener('scroll', run); };
}

/** Keeps a full-screen overlay's content inside the part of the screen the keyboard leaves visible. */
export function fitAboveKeyboard(overlay: HTMLElement): () => void {
  let covered = 0;
  return watchVisibleArea((top, height) => {
    const below = Math.max(0, overlay.clientHeight - height - top);
    overlay.style.paddingTop = `${top}px`;
    overlay.style.paddingBottom = `${below}px`;
    // the keyboard just came up: there is less room, so bring the field being typed in back into view
    const el = document.activeElement;
    if (below > covered && el && overlay.contains(el)) el.scrollIntoView({ block: 'nearest' });
    covered = below;
  });
}

/* ---------- toast ---------- */

export function toast(msg: string, action?: { label: string; fn: () => void }, ms = action ? 5000 : 2500) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const el = h('div', { class: 'toast', role: 'status' }, h('span', {}, msg),
    action ? h('button', { class: 'ghost', onClick: () => { action.fn(); el.remove(); } }, action.label) : null);
  document.body.append(el);
  const stop = watchVisibleArea((top, height) => {
    const below = document.documentElement.clientHeight - height - top;
    el.style.bottom = below > 80 ? `${below + 12}px` : ''; // a small difference is the browser's own bars, not a keyboard
  });
  setTimeout(() => { el.remove(); stop(); }, ms);
}

/* ---------- bottom sheet ---------- */

export interface Sheet { el: HTMLElement; body: HTMLElement; close: () => void }

/** Opens a modal bottom sheet. Escape, the ✕ button or tapping outside closes it. */
export function sheet(title: string, onClose?: () => void): Sheet {
  const body = h('div', { class: 'sheet-body' });
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    stopFitting();
    onClose?.();
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && document.querySelector('.overlay:last-of-type') === overlay) close(); };
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheet-head' }, h('h2', {}, title), h('button', { class: 'ghost', 'aria-label': '閉じる', onClick: close }, '✕')),
    body);
  const overlay = h('div', { class: 'overlay', onClick: (e: Event) => { if (e.target === overlay) close(); } }, panel);
  const stopFitting = fitAboveKeyboard(overlay);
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

export function datalist(id: string, options: string[]): HTMLDataListElement {
  return h('datalist', { id }, options.map((o) => h('option', { value: o })));
}

/** replaceChildren / append that skip null, false and nested arrays like h() does. */
export function fill(el: Element, ...kids: Kid[]) { el.replaceChildren(); append(el, kids); }
export function add(el: Element, ...kids: Kid[]) { append(el, kids); }
