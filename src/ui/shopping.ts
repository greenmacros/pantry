// 買い物: what to buy, grouped by store. Pick the store you are in to see only what can be bought there.
import { qtyFmt } from '../core/format';
import type { Product, ShoppingItem } from '../core/types';
import type { SortRef, Store } from '../data/store';
import { storeSlot, storeTag, tint } from './colors';
import { add, field, fill, h, sheet, toast } from './dom';
import { pickProducts } from './picker';
import { grip, sortable } from './sortable';
import { addStoreDialog } from './stores';
import { addToShopping, buyWithToast, openProduct } from './product';

const ui = { store: '' };
const NO_STORE = 'お店未設定';

interface Need {
  /** what drag and drop reorders: the product itself, or a list item without a product */
  ref: SortRef;
  order: number;
  name: string;
  product: Product | null;
  item: ShoppingItem;
  /** Stores where it can be bought, preferred first. */
  stores: string[];
}

/** What people put on the list, each product once. */
function needs(store: Store): Need[] {
  const out: Need[] = [];
  const seen = new Set<string>();
  for (const s of store.shopping) {
    const p = s.product_id ? store.products.get(s.product_id) : undefined;
    if (p) {
      if (p.archived || seen.has(p.id)) continue;
      seen.add(p.id);
      out.push({ ref: { kind: 'product', id: p.id }, order: p.sort_order, name: p.name, product: p, item: s, stores: p.stores });
    } else {
      out.push({ ref: { kind: 'item', id: s.id }, order: s.sort_order, name: s.name, product: null, item: s, stores: s.store ? [s.store] : [] });
    }
  }
  return out.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'ja'));
}

export const needCount = (store: Store) => needs(store).length;

/** How many, and a note for whoever is at the store. */
function editItem(store: Store, n: Need) {
  const sh = sheet(n.name);
  let qty = n.item.qty ?? 1;
  const count = h('span', { class: 'count-value', 'aria-live': 'polite' });
  const less = h('button', { class: 'round', 'aria-label': '1つ減らす', onClick: () => { qty = Math.max(1, qty - 1); draw(); } }, '−');
  const draw = () => { count.textContent = qtyFmt(qty); less.disabled = qty <= 1; };
  draw();
  const note = h('input', { type: 'text', value: n.item.note ?? '', maxlength: 100, placeholder: '例: 低脂肪のほう' });
  add(sh.body,
    h('div', { class: 'counter' }, less, count, h('button', { class: 'round', 'aria-label': '1つ増やす', onClick: () => { qty += 1; draw(); } }, '+')),
    field('メモ', note),
    h('div', { class: 'bar between' },
      n.product ? h('button', { class: 'text-btn', onClick: () => { sh.close(); openProduct(store, n.product!.id); } }, '商品を見る') : h('span'),
      h('button', { class: 'primary', onClick: () => {
        store.dispatch({ type: 'shopping.update', id: n.item.id, fields: { qty: qty > 1 ? qty : null, note: note.value.trim() } });
        sh.close();
      } }, '保存')));
}

export function renderShopping(store: Store, root: HTMLElement) {
  const all = needs(store);
  const stores = store.allStores();
  if (ui.store && !stores.includes(ui.store)) ui.store = '';
  const countIn = (s: string) => all.filter((n) => n.stores.includes(s)).length;

  // one tap: gone from the list, and the date is kept in 記録
  const bought = (n: Need) =>
    buyWithToast(store, n.product ?? store.ensureProduct(n.name, n.item.store), ui.store || n.stores[0] || null, n.item);
  const remove = (n: Need) => {
    // both people may have added the same product: take every copy off
    const items = store.shopping.filter((s) => s.id === n.item.id || (n.product && s.product_id === n.product.id));
    for (const s of items) store.dispatch({ type: 'shopping.delete', id: s.id });
    toast(`${n.name} を消しました`, { label: '元に戻す', fn: () => { for (const s of items) store.dispatch({ type: 'shopping.add', item: s }); } });
  };

  const stTint = (name: string) => tint(storeSlot(store.household, stores, name));
  const row = (n: Need) => h('div', { class: 'shop-row', 'data-id': `${n.ref.kind}:${n.ref.id}` },
    grip(n.name),
    h('button', { class: 'check-btn', 'aria-label': `${n.name} を買った`, onClick: () => bought(n) }),
    h('button', { class: 'item-main', onClick: () => editItem(store, n) },
      h('span', { class: 'item-text' },
        h('span', { class: 'nm' }, n.name, n.item.qty ? h('span', { class: 'times' }, ` ×${qtyFmt(n.item.qty)}`) : null),
        h('span', { class: 'meta' },
          n.item.note ? h('span', { class: 'item-note' }, n.item.note) : null,
          // other places it can be bought
          n.stores.filter((s) => s !== (ui.store || n.stores[0])).map((s) => storeTag(store.household, stores, s, 'mini'))))),
    h('button', { class: 'remove', 'aria-label': `${n.name} をリストから消す`, onClick: () => remove(n) }, '消す'));

  // add from the product list; a name typed in the picker's search box that isn't there yet gets registered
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
      label: '商品にも登録されます',
      onAdd: (name, where) => addToShopping(store, store.ensureProduct(name, where || ui.store)),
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
      h('p', { class: 'muted' }, '上のボタンか「商品」タブから追加できます。'))];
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
