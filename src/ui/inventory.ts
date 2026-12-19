// 在庫: everything at home, searchable and filterable by store, with −1/+1 on each row.
import { STATUS, daysLeftText, qtyFmt } from '../core/format';
import type { Status } from '../core/forecast';
import { normalizeName } from '../core/importList';
import type { Store } from '../data/store';
import { storeTag, storeSlot, tint } from './colors';
import { fill, h } from './dom';
import { newProduct, openProduct, quickChange } from './product';
import { scanToFind } from './scanner';
import { grip, sortable } from './sortable';

const ui = { query: '', store: '', sort: 'status' as 'status' | 'name' | 'place' | 'manual' };
const ORDER: Record<Status, number> = { out: 0, low: 1, ok: 2, unknown: 3 };

export function renderInventory(store: Store, root: HTMLElement, goShopping: () => void) {
  const stores = store.allStores();
  const list = h('div', { class: 'cards' });
  const search = h('input', { type: 'search', class: 'search', placeholder: '商品を検索', value: ui.query, 'aria-label': '商品を検索',
    onInput: (e: Event) => { ui.query = (e.target as HTMLInputElement).value; drawList(); } });

  const drawList = () => {
    const q = normalizeName(ui.query);
    let items = store.activeProducts().filter((p) =>
      (!q || normalizeName(p.name).includes(q) || p.barcode === ui.query.trim()) && (!ui.store || p.stores.includes(ui.store)));
    if (ui.sort === 'status') items = items.sort((a, b) => ORDER[store.forecast(a.id).status] - ORDER[store.forecast(b.id).status] || (store.forecast(a.id).daysLeft ?? 1e9) - (store.forecast(b.id).daysLeft ?? 1e9));
    if (ui.sort === 'manual') items = items.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'ja'));
    if (ui.sort === 'place') items = items.sort((a, b) => (a.location || '～').localeCompare(b.location || '～', 'ja'));

    if (!store.products.size) {
      fill(list, h('div', { class: 'empty-state' },
        h('p', { class: 'empty-title' }, 'まだ商品がありません'),
        h('p', { class: 'muted' }, '「追加」かスキャンで登録するか、設定の「リストを取り込む」でいつもの買い物リストを貼り付けてください。')));
      return;
    }
    if (!items.length) { fill(list, h('p', { class: 'empty-state' }, '該当する商品がありません')); return; }

    let lastPlace: string | null = null;
    fill(list, ...items.flatMap((p) => {
      const f = store.forecast(p.id);
      const q = store.qty(p.id);
      const rows: HTMLElement[] = [];
      if (ui.sort === 'place' && p.location !== lastPlace) { lastPlace = p.location; rows.push(h('h3', { class: 'group' }, p.location || '場所未設定')); }
      // the card's edge carries the colour of the store it is usually bought at
      const edge = p.stores[0] ? tint(storeSlot(store.household, stores, p.stores[0])) : '';
      rows.push(h('div', { class: `card-row s-${f.status} ${ui.sort === 'manual' ? 'has-grip' : ''}`, style: edge, 'data-id': p.id },
        ui.sort === 'manual' ? grip(p.name) : null,
        h('button', { class: 'item-main', onClick: () => openProduct(store, p.id) },
          h('span', { class: 'item-text' },
            h('span', { class: 'nm' }, p.name),
            h('span', { class: 'meta' },
              f.status === 'unknown' ? null : h('span', { class: 'qty' }, qtyFmt(q), h('small', {}, p.unit)),
              h('span', { class: `state st-${f.status}` }, f.status === 'ok' ? daysLeftText(f.daysLeft) || STATUS.ok.label : STATUS[f.status].label),
              p.stores.slice(0, 2).map((s) => storeTag(store.household, stores, s, 'mini'))))),
        h('div', { class: 'stepper' },
          h('button', { class: 'step', 'aria-label': `${p.name} を1つ減らす`, disabled: q <= 0, onClick: () => quickChange(store, p, -1) }, '−'),
          h('button', { class: 'step', 'aria-label': `${p.name} を1つ増やす`, onClick: () => quickChange(store, p, 1) }, '+'))));
      return rows;
    }));
  };

  const need = store.activeProducts().filter((p) => store.forecast(p.id).needsBuying).length;
  fill(root,
    need ? h('button', { class: 'alert', onClick: goShopping }, h('span', { class: 'alert-count' }, String(need)), h('span', { class: 'alert-text' }, 'そろそろ買うものがあります'), h('span', { class: 'alert-go' }, '買い物リスト')) : null,
    h('div', { class: 'toolbar' }, search,
      h('button', { class: 'tonal', onClick: () => scanToFind(store) }, 'スキャン'),
      h('button', { class: 'primary', onClick: () => newProduct(store, ui.store ? { stores: [ui.store] } : {}) }, '追加')),
    stores.length ? h('div', { class: 'chips scroll' },
      h('button', { class: 'chip-btn', 'aria-pressed': String(!ui.store), onClick: () => { ui.store = ''; renderInventory(store, root, goShopping); } }, 'すべて'),
      stores.map((s) => h('button', { class: 'chip-btn store-chip', style: tint(storeSlot(store.household, stores, s)), 'aria-pressed': String(ui.store === s),
        onClick: () => { ui.store = s; renderInventory(store, root, goShopping); } }, s))) : null,
    h('div', { class: 'sortbar' }, h('span', { class: 'muted' }, '並び順'),
      h('div', { class: 'seg' }, ([['status', '要注意順'], ['name', '名前'], ['place', '場所'], ['manual', '手動']] as const).map(([v, label]) =>
        h('button', { 'aria-pressed': String(ui.sort === v), onClick: () => { ui.sort = v; renderInventory(store, root, goShopping); } }, label)))),
    list);
  // in manual order, drag the grip to move a product (only among the ones currently shown)
  sortable(list, { item: '.card-row', onEnd: (ids) => store.reorder(ids.map((id) => ({ kind: 'product' as const, id }))) });
  drawList();
  return { refresh: drawList };
}
