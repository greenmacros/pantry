// Store identity colours. Eight validated hues (light and dark steps live in style.css as --c0..--c7).
// A store keeps the slot saved for it; stores without one get a slot by their position in the list.
// The store's name is always shown next to its colour, so colour is never the only cue.
import type { Household } from '../core/types';
import { h } from './dom';

export const SLOTS = 8;
export const SLOT_NAMES = ['青', 'オレンジ', 'ミント', '黄', 'ピンク', '緑', '紫', '赤'];

export function storeSlot(hh: Household, stores: string[], name: string): number {
  const saved = hh.store_colors?.[name];
  if (typeof saved === 'number' && saved >= 0 && saved < SLOTS) return saved;
  const i = stores.indexOf(name);
  return (i < 0 ? 0 : i) % SLOTS;
}

/** Inline style that sets --c for one element. */
export const tint = (slot: number) => `--c: var(--c${slot}); --c-soft: var(--c${slot}-soft)`;

/** A small coloured tag with the store name. */
export function storeTag(hh: Household, stores: string[], name: string, extra = ''): HTMLElement {
  return h('span', { class: `store-tag ${extra}`, style: tint(storeSlot(hh, stores, name)) }, name);
}
