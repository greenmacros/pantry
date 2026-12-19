// 買い物: what to buy, grouped by store. Pick the store you are in to see only what can be bought there.
import { qtyFmt } from '../core/format';
import type { Product, ShoppingItem } from '../core/types';
import type { SortRef, Store } from '../data/store';
import { storeSlot, storeTag, tint } from './colors';
import { fill, h, toast } from './dom';
import { pickProducts } from './picker';
import { grip, sortable } from './sortable';
import { addStoreDialog } from './stores';
import { openProduct, purchaseDialog } from './product';

const ui = { store: '' };
const NO_STORE = 'お店未設定';

export interface Need {
  key: string;
  /** what drag and drop reorders: the product itself, or a free list item */
  ref: SortRef;
  order: number;
  name: string;
  product: Product | null;
  item: ShoppingItem | null;
  /** Stores where it can be bought, preferred first. */
  stores: string[];
  reason: string;
  auto: boolean;
}

/** Products the forecast flags plus manual items, without duplicates. */
export function needs(store: Store): Need[] {
  const out: Need[] = [];
  const seen = new Set<string>();
  for (const p of store.activeProducts()) {
    const f = store.forecast(p.id);
    const item = store.shopping.find((s) => s.product_id === p.id) ?? null;
    if (!f.needsBuying && !item) continue;
    seen.add(p.id);
    const state = f.status === 'out' ? '在庫なし' : f.status === 'low' ? `残り${qtyFmt(store.qty(p.id))}${p.unit}` : '';
    // a suggested amount only means something once the product has history
    const amount = f.status === 'unknown' ? '' : `目安 ${f.suggestedQty}${p.unit}`;
    out.push({ key: p.id, ref: { kind: 'product', id: p.id }, order: p.sort_order, name: p.name, product: p, item, stores: p.stores, auto: f.needsBuying,
      reason: [state, amount].filter(Boolean).join(' · ') });
  }
  for (const s of store.shopping) {
    if (s.product_id && seen.has(s.product_id)) continue;
    if (s.product_id && store.products.get(s.product_id)?.archived) continue;
    out.push({ key: s.id, ref: { kind: 'item', id: s.id }, order: s.sort_order, name: s.name, product: null, item: s, stores: s.store ? [s.store] : [], reason: s.qty ? `${qtyFmt(s.qty)}` : '', auto: false });
  }
  return out.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'ja'));
}

export const needCount = (store: Store) => needs(store).length;

export function renderShopping(store: Store, root: HTMLElement) {
  const all = needs(store);
  const stores = store.allStores();
  if (ui.store && !stores.includes(ui.store)) ui.store = '';
  const countIn = (s: string) => all.filter((n) => n.stores.includes(s)).length;

  const bought = (n: Need) => {
    if (n.product) purchaseDialog(store, n.product, ui.store || undefined);
    else if (n.item) {
      const item = n.item;
      store.dispatch({ type: 'shopping.delete', id: item.id });
      toast(`${n.name} を買いました`, { label: '元に戻す', fn: () => store.dispatch({ type: 'shopping.add', item }) });
    }
  };
  const remove = (n: Need) => {
    if (!n.item) return;
    const item = n.item;
    store.dispatch({ type: 'shopping.delete', id: item.id });
    toast(`${n.name} を消しました`, { label: '元に戻す', fn: () => store.dispatch({ type: 'shopping.add', item }) });
  };

  const stTint = (name: string) => tint(storeSlot(store.household, stores, name));
  const row = (n: Need) => h('div', { class: `shop-row ${n.auto ? 'auto' : ''}`, 'data-id': `${n.ref.kind}:${n.ref.id}` },
    grip(n.name),
    h('button', { class: 'check-btn', 'aria-label': `${n.name} を買った`, onClick: () => bought(n) }),
    h('button', { class: 'item-main', onClick: () => { if (n.product) openProduct(store, n.product.id); } },
      h('span', { class: 'item-text' },
        h('span', { class: 'nm' }, n.name),
        h('span', { class: 'meta' },
          n.reason ? h('span', { class: `state ${n.auto ? 'st-low' : ''}` }, n.reason) : null,
          // other places it can be bought
          n.stores.filter((s) => s !== (ui.store || n.stores[0])).map((s) => storeTag(store.household, stores, s, 'mini'))))),
    n.item ? h('button', { class: 'remove', 'aria-label': `${n.name} をリストから消す`, onClick: () => remove(n) }, '消す') : null);

  // add from the product list; something not registered can still be typed in the picker's search box
  const onList = new Set(all.map((n) => n.product?.id).filter(Boolean));
  const openPicker = () => pickProducts(store, {
    title: ui.store ? `${ui.store}で買うもの` : '買い物リストに追加',
    storeFilter: ui.store,
    multiple: true,
    disabled: (p) => (onList.has(p.id) ? 'リストにあります' : null),
    onPick: (ps) => {
      for (const p of ps) {
        store.addShoppingItem({ product_id: p.id, name: p.name });
      }
      toast(`${ps.length}件を追加しました`);
    },
    freeText: {
      label: '商品登録せずにリストだけに追加',
      onAdd: (name, where) => { store.addShoppingItem({ name, store: where || ui.store || null }); },
    },
  });

  const group = (name: string, ns: Need[]) => h('section', { class: 'store-group', style: name === NO_STORE ? '' : stTint(name) },
    h('header', {}, h('span', { class: 'store-name' }, name), h('span', { class: 'count' }, `${ns.length}件`)),
    makeSortable(h('div', { class: 'group-rows' }, ns.map(row))));
  const makeSortable = (el: HTMLElement) => {
    sortable(el, { item: '.shop-row', onEnd: (ids) => store.reorder(ids.map((x) => { const [kind, id] = x.split(':'); return { kind: kind as SortRef['kind'], id }; })) });
    return el;
  };

  let body: (HTMLElement | null)[];
  if (!all.length) {
    body = [h('div', { class: 'empty-state' }, h('p', { class: 'empty-title' }, '今は買うものはありません'),
      h('p', { class: 'muted' }, '在庫が減ると自動でここに出ます。'))];
  } else if (ui.store) {
    const here = all.filter((n) => n.stores.includes(ui.store));
    const elsewhere = all.length - here.length;
    body = [
      here.length ? group(ui.store, here) : h('p', { class: 'empty-state' }, `${ui.store}で買うものはありません`),
      elsewhere ? h('p', { class: 'muted center' }, `他のお店で買うもの ${elsewhere}件`) : null,
    ];
  } else {
    // everything, grouped under each item's preferred store
    const groups = new Map<string, Need[]>();
    for (const s of [...stores, NO_STORE]) groups.set(s, []);
    for (const n of all) groups.get(n.stores[0] ?? NO_STORE)!.push(n);
    body = [...groups].filter(([, ns]) => ns.length).map(([s, ns]) => group(s, ns));
  }

  fill(root,
    h('div', { class: 'chips scroll', role: 'group', 'aria-label': 'お店' },
      h('button', { class: 'chip-btn', 'aria-pressed': String(!ui.store), onClick: () => { ui.store = ''; renderShopping(store, root); } }, 'すべて', h('span', { class: 'chip-count' }, String(all.length))),
      stores.map((s) => h('button', { class: 'chip-btn store-chip', style: stTint(s), 'aria-pressed': String(ui.store === s), onClick: () => { ui.store = s; renderShopping(store, root); } },
        s, countIn(s) ? h('span', { class: 'chip-count' }, String(countIn(s))) : null)),
      h('button', { class: 'chip-btn add-chip', onClick: () => addStoreDialog(store, (name) => { ui.store = name; renderShopping(store, root); }) }, '＋ お店')),
    h('button', { class: 'add-wide', onClick: openPicker }, ui.store ? `＋ ${ui.store}で買うものを追加` : '＋ 買うものを追加'),
    ...body);
}
