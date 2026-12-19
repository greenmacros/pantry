// Drag and drop reordering for touch (iPhone Safari) and mouse, with pointer events.
// Dragging starts only from the grip, so swiping elsewhere still scrolls the page normally.
import { h } from './dom';

let active = 0;
/** True while a drag is in progress: re-rendering then would yank the row out from under the finger. */
export const isDragging = () => active > 0;
const endListeners = new Set<() => void>();
export const onDragEnd = (fn: () => void) => { endListeners.add(fn); };

export const grip = (label: string) => h('span', { class: 'grip', role: 'button', 'aria-label': `${label} を並べ替え`, title: 'ドラッグして並べ替え' });

export interface SortableOptions {
  /** Selector of the draggable rows (direct children of the container); each needs data-id. */
  item: string;
  /** Called with the ids in their new order, only when the order changed. */
  onEnd: (ids: string[]) => void;
}

export function sortable(container: HTMLElement, o: SortableOptions) {
  container.addEventListener('pointerdown', (e) => {
    const handle = (e.target as HTMLElement).closest('.grip');
    if (!handle || !container.contains(handle) || e.button > 0) return;
    const row = handle.closest(o.item) as HTMLElement | null;
    if (!row || row.parentElement !== container) return;
    e.preventDefault();
    start(row, e);
  });

  function start(row: HTMLElement, e: PointerEvent) {
    const rows = () => [...container.children].filter((c) => c.matches(o.item)) as HTMLElement[];
    const before = rows().map((r) => r.dataset.id!);
    const rect = row.getBoundingClientRect();
    const offset = e.clientY - rect.top;
    const placeholder = h('div', { class: 'sort-placeholder', style: `height:${rect.height}px` });
    row.after(placeholder);
    Object.assign(row.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, zIndex: '60', pointerEvents: 'none' });
    row.classList.add('dragging');
    active++;
    let y = e.clientY;
    let raf = 0;

    const place = () => {
      row.style.top = `${y - offset}px`;
      // the placeholder goes before the first row whose middle is below the finger
      const others = rows().filter((r) => r !== row);
      const target = others.find((r) => { const b = r.getBoundingClientRect(); return y < b.top + b.height / 2; });
      if (target) { if (placeholder.nextElementSibling !== target) target.before(placeholder); }
      else if (others.length) others[others.length - 1].after(placeholder);
    };
    const scroll = () => {
      // near the top or bottom edge, scroll so long lists can be reordered end to end
      const edge = 90;
      const speed = y < edge ? -(edge - y) / 6 : y > innerHeight - edge ? (y - (innerHeight - edge)) / 6 : 0;
      const scroller = row.closest('.sheet') ?? document.scrollingElement;
      if (speed && scroller) { scroller.scrollBy(0, speed); place(); }
      raf = requestAnimationFrame(scroll);
    };
    raf = requestAnimationFrame(scroll);

    const move = (ev: PointerEvent) => { if (ev.pointerId !== e.pointerId) return; ev.preventDefault(); y = ev.clientY; place(); };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      placeholder.replaceWith(row);
      row.removeAttribute('style');
      row.classList.remove('dragging');
      active--;
      const after = rows().map((r) => r.dataset.id!);
      if (after.join() !== before.join()) o.onEnd(after);
      endListeners.forEach((fn) => fn());
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
}
