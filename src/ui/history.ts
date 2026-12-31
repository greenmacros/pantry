// 記録: what was bought, day by day, newest first.
import { dayLabel, qtyFmt, yen } from '../core/format';
import type { StockEvent } from '../core/types';
import type { Store } from '../data/store';
import { storeTag } from './colors';
import { fill, h } from './dom';
import { canUndo, openProduct } from './product';

const PAGE = 100;
let shown = PAGE;

export function renderHistory(store: Store, root: HTMLElement) {
  const all = store.purchases();
  if (!all.length) {
    fill(root, h('div', { class: 'empty-state' }, h('p', { class: 'empty-title' }, 'まだ記録がありません'),
      h('p', { class: 'muted' }, '買い物リストで「買った」にすると、日付がここに残ります。')));
    return;
  }
  const days = new Map<string, StockEvent[]>();
  for (const e of all.slice(0, shown)) {
    const key = dayLabel(new Date(e.created_at));
    const list = days.get(key);
    if (list) list.push(e); else days.set(key, [e]);
  }
  const stores = store.allStores();
  const who = (uid: string | null) => (store.members.length > 1 && store.members.find((m) => m.user_id === uid)?.display_name) || '';
  const row = (e: StockEvent) => h('div', { class: 'log-row' },
    h('button', { class: 'item-main', onClick: () => openProduct(store, e.product_id) },
      h('span', { class: 'item-text' },
        h('span', { class: 'nm' }, store.products.get(e.product_id)?.name ?? '（不明な商品）'),
        h('span', { class: 'meta' },
          e.store ? storeTag(store.household, stores, e.store, 'mini') : null,
          [e.delta !== 1 ? `×${qtyFmt(e.delta)}` : '', e.price !== null ? yen(e.price) : '', who(e.user_id)].filter(Boolean).join(' · ')))),
    canUndo(store, e) ? h('button', { class: 'remove', 'aria-label': `${store.products.get(e.product_id)?.name ?? ''} の記録を取り消す`,
      onClick: () => store.dispatch({ type: 'event.delete', id: e.id }) }, '取消') : null);

  fill(root,
    [...days].map(([label, es]) => h('section', { class: 'store-group' },
      h('header', {}, h('span', { class: 'log-day' }, label), h('span', { class: 'count' }, `${es.length}件`)),
      h('div', { class: 'group-rows' }, es.map(row)))),
    all.length > shown ? h('button', { class: 'more', onClick: () => { shown += PAGE; renderHistory(store, root); } }, 'もっと見る') : null);
}
