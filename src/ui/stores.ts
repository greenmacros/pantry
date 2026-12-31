// Adding a store from wherever one is missing (shopping list, purchase dialog, product form, settings).
import { normalizeName } from '../core/importList';
import type { Store } from '../data/store';
import { SLOTS, SLOT_NAMES, storeSlot, tint } from './colors';
import { add, h, isSubmitKey, sheet, toast } from './dom';

/** Adds `name` to the household's stores (no-op if it exists, ignoring width/case). Returns the stored name. */
export function ensureStore(store: Store, name: string, slot?: number): string {
  const v = name.trim();
  const existing = store.allStores().find((s) => normalizeName(s) === normalizeName(v));
  if (existing) return existing;
  const fields: { stores: string[]; store_colors?: Record<string, number> } = { stores: [...store.household.stores, v] };
  if (slot !== undefined) fields.store_colors = { ...store.household.store_colors, [v]: slot };
  store.dispatch({ type: 'household.update', id: store.householdId, fields });
  return v;
}

export function addStoreDialog(store: Store, onAdded?: (name: string) => void) {
  const sh = sheet('お店を追加');
  const input = h('input', { type: 'text', maxlength: 40, placeholder: '例: 西松屋', 'aria-label': 'お店の名前' });
  // suggest the first colour no store uses yet
  const used = new Set(store.allStores().map((s) => storeSlot(store.household, store.allStores(), s)));
  let slot = [...Array(SLOTS).keys()].find((i) => !used.has(i)) ?? store.allStores().length % SLOTS;
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': '色' });
  const drawSwatches = () => {
    swatches.replaceChildren(...[...Array(SLOTS).keys()].map((i) => h('button', {
      type: 'button', class: 'swatch', role: 'radio', style: tint(i), 'aria-checked': String(i === slot), 'aria-label': SLOT_NAMES[i],
      onClick: () => { slot = i; drawSwatches(); },
    })));
  };
  drawSwatches();
  const save = () => {
    if (!input.value.trim()) { input.focus(); return; }
    const name = ensureStore(store, input.value, slot);
    sh.close();
    toast(`${name} を追加しました`);
    onAdded?.(name);
  };
  input.addEventListener('keydown', (e) => { if (isSubmitKey(e)) save(); });
  add(sh.body, h('label', {}, '名前', input), h('label', {}, '色'), swatches,
    h('div', { class: 'bar end' }, h('button', { class: 'primary', onClick: save }, '追加')));
  input.focus();
}
