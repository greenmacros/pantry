// 商品: everything the household buys, searchable and filterable by store, one tap away from the shopping list.
import { dayLabel } from '../core/format';
import { normalizeName } from '../core/importList';
import type { Store } from '../data/store';
import { storeTag, storeSlot, tint } from './colors';
import { fill, h } from './dom';
import { addToShopping, newProduct, openProduct } from './product';
import { scanToFind } from './scanner';
import { grip, sortable } from './sortable';

const ui = { query: '', store: '', sort: 'name' as 'name' | 'category' | 'last' | 'manual' };

export function renderProducts(store: Store, root: HTMLElement) {
  const stores = store.allStores();
  if (ui.store && !stores.includes(ui.store)) ui.store = '';
  const last = store.lastPurchases();
  const onList = new Set(store.shopping.map((s) => s.product_id));
  const list = h('div', { class: 'cards' });
  const search = h('input', { type: 'search', class: 'search', placeholder: '商品を検索', value: ui.query, 'aria-label': '商品を検索',
    onInput: (e: Event) => { ui.query = (e.target as HTMLInputElement).value; drawList(); } });

  const drawList = () => {
    const q = normalizeName(ui.query);
    const items = store.activeProducts().filter((p) =>
      (!q || normalizeName(p.name).includes(q) || p.barcode === ui.query.trim()) && (!ui.store || p.stores.includes(ui.store)));
    if (ui.sort === 'manual') items.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'ja'));
    // longest ago first, so what hasn't been bought in a while is on top; never bought goes last
    const at = (id: string) => (last.has(id) ? Date.parse(last.get(id)!.created_at) : Infinity);
    if (ui.sort === 'last') items.sort((a, b) => (at(a.id) === at(b.id) ? 0 : at(a.id) - at(b.id)));
    // no category goes last
    if (ui.sort === 'category') items.sort((a, b) => Number(!a.category) - Number(!b.category) || a.category.localeCompare(b.category, 'ja'));

    if (!store.products.size) {
      fill(list, h('div', { class: 'empty-state' },
        h('p', { class: 'empty-title' }, 'まだ商品がありません'),
        h('p', { class: 'muted' }, '「追加」かスキャンで登録するか、設定の「リストを取り込む」でいつもの買い物リストを貼り付けてください。')));
      return;
    }
    if (!items.length) { fill(list, h('p', { class: 'empty-state' }, '該当する商品がありません')); return; }

    let lastCategory: string | null = null;
    fill(list, items.flatMap((p) => {
      const rows: HTMLElement[] = [];
      if (ui.sort === 'category' && p.category !== lastCategory) { lastCategory = p.category; rows.push(h('h3', { class: 'group' }, p.category || 'カテゴリなし')); }
      const bought = last.get(p.id);
      const listed = onList.has(p.id);
      // the card's edge carries the colour of the store it is usually bought at
      const edge = p.stores[0] ? tint(storeSlot(store.household, stores, p.stores[0])) : '';
      rows.push(h('div', { class: `card-row ${ui.sort === 'manual' ? 'has-grip' : ''}`, style: edge, 'data-id': p.id },
        ui.sort === 'manual' ? grip(p.name) : null,
        h('button', { class: 'item-main', onClick: () => openProduct(store, p.id) },
          h('span', { class: 'item-text' },
            h('span', { class: 'nm' }, p.name),
            h('span', { class: 'meta' },
              bought ? h('span', {}, `前回 ${dayLabel(new Date(bought.created_at))}`) : null,
              p.stores.slice(0, 2).map((s) => storeTag(store.household, stores, s, 'mini'))))),
        h('button', { class: 'tonal to-list', disabled: listed, 'aria-label': listed ? `${p.name} はリストにあります` : `${p.name} を買い物リストに追加`,
          onClick: () => addToShopping(store, p) }, listed ? 'リスト済' : '＋ リスト')));
      return rows;
    }));
  };

  const redraw = () => renderProducts(store, root);
  fill(root,
    h('div', { class: 'toolbar' }, search,
      h('button', { class: 'tonal', onClick: () => scanToFind(store) }, 'スキャン'),
      h('button', { class: 'primary', onClick: () => newProduct(store, ui.store ? { stores: [ui.store] } : {}) }, '追加')),
    stores.length ? h('div', { class: 'chips scroll' },
      h('button', { class: 'chip-btn', 'aria-pressed': String(!ui.store), onClick: () => { ui.store = ''; redraw(); } }, 'すべて'),
      stores.map((s) => h('button', { class: 'chip-btn store-chip', style: tint(storeSlot(store.household, stores, s)), 'aria-pressed': String(ui.store === s),
        onClick: () => { ui.store = s; redraw(); } }, s))) : null,
    h('div', { class: 'sortbar' }, h('span', { class: 'muted' }, '並び順'),
      h('div', { class: 'seg' }, ([['name', '名前'], ['category', 'カテゴリ'], ['last', '前回が古い'], ['manual', '手動']] as const).map(([v, label]) =>
        h('button', { 'aria-pressed': String(ui.sort === v), onClick: () => { ui.sort = v; redraw(); } }, label)))),
    list);
  // in manual order, drag the grip to move a product (only among the ones currently shown)
  sortable(list, { item: '.card-row', onEnd: (ids) => store.reorder(ids.map((id) => ({ kind: 'product' as const, id }))) });
  drawList();
}
