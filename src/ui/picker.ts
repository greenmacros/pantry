// Choose products from the list instead of typing: search, filter by store, tap to select.
import { dayLabel } from '../core/format';
import { normalizeName } from '../core/importList';
import type { Product } from '../core/types';
import type { Store } from '../data/store';
import { storeSlot, storeTag, tint } from './colors';
import { add, fill, h, sheet } from './dom';

export interface PickOptions {
  title: string;
  /** Pre-selected store filter ('' = all). */
  storeFilter?: string;
  /** Several at once with a confirm button, or one tap = done. */
  multiple: boolean;
  /** Products shown greyed out with this note (e.g. already on the list). */
  disabled?: (p: Product) => string | null;
  confirmLabel?: (n: number) => string;
  onPick: (products: Product[]) => void;
  /** Free text for something that is not a product yet. */
  freeText?: { label: string; onAdd: (name: string, store: string) => void };
}

export function pickProducts(store: Store, o: PickOptions) {
  const sh = sheet(o.title);
  sh.el.classList.add('tall'); // same height however few results, so the search box stays put while typing
  const stores = store.allStores();
  let filter = o.storeFilter && stores.includes(o.storeFilter) ? o.storeFilter : '';
  let query = '';
  const last = store.lastPurchases();
  const chosen = new Set<string>();

  const search = h('input', { type: 'search', class: 'search', placeholder: '商品を検索', 'aria-label': '商品を検索',
    onInput: (e: Event) => { query = (e.target as HTMLInputElement).value; drawList(); } });
  const chips = h('div', { class: 'chips scroll' });
  const list = h('div', { class: 'pick-list' });
  const footer = h('div', { class: 'pick-footer' });

  const drawChips = () => fill(chips,
    h('button', { class: 'chip-btn', 'aria-pressed': String(!filter), onClick: () => { filter = ''; drawChips(); drawList(); } }, 'すべて'),
    stores.map((s) => h('button', { class: 'chip-btn store-chip', style: tint(storeSlot(store.household, stores, s)), 'aria-pressed': String(filter === s),
      onClick: () => { filter = s; drawChips(); drawList(); } }, s)));

  const pickChosen = () => o.onPick([...chosen].map((id) => store.products.get(id)!).filter(Boolean));
  const drawFooter = () => {
    if (!o.multiple) return;
    fill(footer, h('button', { class: 'primary big-btn', disabled: !chosen.size, onClick: () => {
      pickChosen();
      sh.close();
    } }, o.confirmLabel ? o.confirmLabel(chosen.size) : `${chosen.size}件を追加`));
  };

  const drawList = () => {
    const q = normalizeName(query);
    const items = store.activeProducts().filter((p) => (!filter || p.stores.includes(filter)) && (!q || normalizeName(p.name).includes(q)));
    const rows = items.map((p) => {
      const note = o.disabled?.(p) ?? null;
      const on = chosen.has(p.id);
      const bought = last.get(p.id);
      return h('button', {
        class: `pick-row ${on ? 'on' : ''}`, disabled: !!note, 'aria-pressed': o.multiple ? String(on) : undefined,
        onClick: () => {
          if (!o.multiple) { o.onPick([p]); sh.close(); return; }
          if (on) chosen.delete(p.id); else chosen.add(p.id);
          drawList(); drawFooter();
        },
      },
        o.multiple ? h('span', { class: 'pick-check', 'aria-hidden': 'true' }) : null,
        h('span', { class: 'item-text' }, h('span', { class: 'nm' }, p.name),
          h('span', { class: 'meta' },
            note ? h('span', {}, note) : bought ? h('span', {}, `前回 ${dayLabel(new Date(bought.created_at))}`) : null,
            p.stores.filter((s) => s !== filter).slice(0, 2).map((s) => storeTag(store.household, stores, s, 'mini')))));
    });
    // free text: whatever was typed in the search box, if nothing matches exactly
    const typed = query.trim();
    const exact = items.some((p) => normalizeName(p.name) === normalizeName(typed));
    fill(list,
      rows.length ? rows : h('p', { class: 'empty-state' }, '該当する商品がありません'),
      o.freeText && typed && !exact ? h('button', { class: 'pick-row free', onClick: () => {
        // keep what was already ticked
        if (chosen.size) pickChosen();
        o.freeText!.onAdd(typed, filter);
        sh.close();
      } },
        h('span', { class: 'item-text' }, h('span', { class: 'nm' }, `「${typed}」を追加`), h('span', { class: 'meta' }, o.freeText.label))) : null,
      o.freeText && !typed ? h('p', { class: 'muted center' }, '一覧にない物は、検索欄に名前を入れると追加できます') : null);
  };

  add(sh.body, h('div', { class: 'pick-search' }, search), stores.length ? chips : null, list, footer);
  drawChips(); drawList(); drawFooter();
}
