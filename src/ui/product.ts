// Product detail sheet and product form.
import { CATEGORIES, dayLabel, qtyFmt, yen } from '../core/format';
import type { Product, ProductInput, ShoppingItem, StockEvent } from '../core/types';
import type { Store } from '../data/store';
import { datalist, field, h, sheet, toast, fill, add } from './dom';
import { scan } from './scanner';
import { storeSlot, storeTag, tint } from './colors';
import { addStoreDialog } from './stores';

/* ---------- detail ---------- */

export function openProduct(store: Store, id: string) {
  const sh = sheet('');
  const render = () => {
    const p = store.products.get(id);
    if (!p) { sh.close(); return; }
    const bought = store.purchases().filter((e) => e.product_id === id);
    const listed = store.shopping.some((s) => s.product_id === id);
    (sh.el.querySelector('.sheet-head h2') as HTMLElement).textContent = p.name;
    const who = (uid: string | null) => store.members.find((m) => m.user_id === uid)?.display_name || '';

    fill(sh.body,
      h('div', { class: 'facts-grid' },
        fact('前回買った日', bought[0] ? dayLabel(new Date(bought[0].created_at)) : 'まだ記録なし'),
        h('div', {}, h('div', { class: 'muted' }, '買う店'), h('div', { class: 'tags' }, p.stores.length ? p.stores.map((x) => storeTag(store.household, store.allStores(), x)) : '未設定')),
        p.category ? fact('カテゴリ', p.category) : null),
      h('div', { class: 'actions' },
        h('button', { class: 'primary', disabled: listed, onClick: () => addToShopping(store, p) }, listed ? 'リスト済' : 'リストに追加'),
        h('button', { onClick: () => buyWithToast(store, p, p.stores[0] ?? null) }, '買った'),
        h('button', { onClick: () => editProduct(store, p) }, '編集')),
      h('div', { class: 'barcode-row' },
        h('span', { class: 'muted' }, 'バーコード'),
        h('span', { class: 'barcode-val' }, p.barcode ?? '未登録'),
        h('button', { class: p.barcode ? 'text-btn' : 'tonal', onClick: () => scan((code) => assignBarcode(store, p, code)) }, p.barcode ? '読み直す' : 'バーコードを登録')),
      p.note ? h('p', { class: 'muted' }, p.note) : null,
      h('div', { class: 'section' }, h('h3', {}, '買った記録'),
        bought.length ? h('ul', { class: 'history' }, bought.slice(0, 30).map((e) =>
          h('li', {},
            h('span', { class: 'log-day' }, dayLabel(new Date(e.created_at))),
            h('span', { class: 'muted grow' }, [e.store ?? '', e.delta !== 1 ? `×${qtyFmt(e.delta)}` : '', e.price !== null ? yen(e.price) : '', who(e.user_id)].filter(Boolean).join(' · ')),
            h('button', { class: 'text-btn small', 'aria-label': 'この記録を編集', onClick: () => editPurchase(store, e) }, '編集'))))
          : h('p', { class: 'muted' }, '買い物リストで「買った」にすると、ここに残ります。')),
    );
  };
  const off = store.subscribe(render);
  const observer = new MutationObserver(() => { if (!sh.el.isConnected) { off(); observer.disconnect(); } });
  observer.observe(document.body, { childList: true });
  render();
}

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Corrects when or where something was bought (ticked a day late, at another store…), or deletes the record. */
export function editPurchase(store: Store, e: StockEvent) {
  const name = store.products.get(e.product_id)?.name ?? '記録';
  const sh = sheet(`${name} の記録`);
  const old = new Date(e.created_at);
  const date = h('input', { type: 'date', value: isoDay(old), max: isoDay(new Date()) });
  const stores = [...new Set([...store.allStores(), ...(e.store ? [e.store] : [])])];
  const where = h('select', {}, h('option', { value: '' }, '—'), stores.map((s) => h('option', { value: s }, s)));
  where.value = e.store ?? '';
  const save = () => {
    const [y, m, d] = date.value.split('-').map(Number);
    if (!y || !m || !d || date.value > isoDay(new Date())) { date.focus(); toast('日付を確認してください'); return; }
    // same time of day, never in the future
    const at = new Date(old);
    at.setFullYear(y, m - 1, d);
    const created_at = date.value === isoDay(old) ? e.created_at : new Date(Math.min(at.getTime(), Date.now())).toISOString();
    store.dispatch({ type: 'event.update', id: e.id, fields: { created_at, store: where.value || null } });
    sh.close();
    toast('保存しました');
  };
  add(sh.body, h('div', { class: 'grid' }, field('買った日', date), field('お店', where)),
    h('div', { class: 'bar between' },
      h('button', { class: 'danger', onClick: () => {
        const undo = store.deletePurchase(e);
        sh.close();
        toast(`${name} の記録を削除しました`, { label: '元に戻す', fn: undo });
      } }, '削除'),
      h('button', { class: 'primary', onClick: save }, '保存')));
}

/** Bought: recorded and off the list in one tap, with an undo. */
export function buyWithToast(store: Store, p: Product, where: string | null, item?: ShoppingItem) {
  const undo = store.buy(p, where, item);
  toast(`${p.name} を買いました`, { label: '元に戻す', fn: undo });
}

/** Saves a scanned code on a product, unless another product already has it. */
export function assignBarcode(store: Store, p: Product, code: string): boolean {
  const other = store.findByBarcode(code);
  if (other && other.id !== p.id) { toast(`このバーコードは「${other.name}」に登録済みです`); return false; }
  store.saveProduct({ ...p, barcode: code });
  toast(`${p.name} にバーコードを登録しました`);
  return true;
}

const fact = (k: string, v: string) => h('div', {}, h('div', { class: 'muted' }, k), h('div', {}, v));

export function addToShopping(store: Store, p: Product) {
  if (store.shopping.some((s) => s.product_id === p.id)) { toast('もうリストにあります'); return; }
  store.addShoppingItem({ product_id: p.id, name: p.name });
  toast(`${p.name} を買い物リストに追加`);
}

/* ---------- form ---------- */

export function newProduct(store: Store, init: Partial<ProductInput> = {}) {
  editProduct(store, null, init);
}

export function editProduct(store: Store, existing: Product | null, init: Partial<ProductInput> = {}) {
  const base: ProductInput = existing
    ? { id: existing.id, household_id: existing.household_id, name: existing.name, barcode: existing.barcode, category: existing.category, stores: [...existing.stores], note: existing.note, archived: existing.archived, sort_order: existing.sort_order }
    : { id: crypto.randomUUID(), household_id: store.householdId, name: '', barcode: null, category: '', stores: [], note: '', archived: false, ...init };
  const sh = sheet(existing ? '商品を編集' : '商品を追加');
  const name = h('input', { type: 'text', value: base.name, required: true, maxlength: 80, autocomplete: 'off' });
  const barcode = h('input', { type: 'text', value: base.barcode ?? '', inputmode: 'numeric', maxlength: 64, placeholder: '任意' });
  const category = h('input', { type: 'text', value: base.category, list: 'dl-cats', maxlength: 30 });
  const note = h('input', { type: 'text', value: base.note, maxlength: 200 });
  const archived = h('input', { type: 'checkbox', checked: base.archived });
  const chosen = new Set(base.stores);
  const order = [...base.stores];
  const storeBox = h('div', { class: 'chips' });

  const renderStores = () => {
    const all = [...new Set([...store.allStores(), ...order])];
    fill(storeBox, ...all.map((s) => h('button', {
      type: 'button', class: 'chip-btn store-chip', style: tint(storeSlot(store.household, store.allStores(), s)), 'aria-pressed': String(chosen.has(s)),
      onClick: () => {
        if (chosen.has(s)) { chosen.delete(s); order.splice(order.indexOf(s), 1); } else { chosen.add(s); order.push(s); }
        renderStores();
      },
    }, s, chosen.has(s) && order[0] === s && chosen.size > 1 ? h('span', { class: 'chip-count' }, 'メイン') : null)),
    h('button', { type: 'button', class: 'chip-btn add-chip', onClick: () => addStoreDialog(store, (name) => { if (!chosen.has(name)) { chosen.add(name); order.push(name); } renderStores(); }) }, '＋ お店'));
  };
  renderStores();

  const save = () => {
    const n = name.value.trim();
    if (!n) { name.focus(); return; }
    const code = barcode.value.trim() || null;
    const dup = code ? store.findByBarcode(code) : undefined;
    if (dup && dup.id !== base.id) { toast(`このバーコードは「${dup.name}」に登録済みです`); return; }
    const fields: ProductInput = {
      ...base, name: n, barcode: code, category: category.value.trim(),
      stores: order.filter((s) => chosen.has(s)),
      note: note.value.trim(), archived: archived.checked,
    };
    store.saveProduct(fields);
    sh.close();
    toast(existing ? '保存しました' : `${n} を追加しました`);
  };

  add(sh.body, 
    datalist('dl-cats', [...new Set([...CATEGORIES, ...[...store.products.values()].map((p) => p.category).filter(Boolean)])]),
    h('div', { class: 'grid' },
      field('名前 *', name, 'full'),
      h('label', { class: 'full' }, 'バーコード', h('div', { class: 'inline' }, barcode,
        h('button', { type: 'button', class: 'tonal', onClick: () => scan((code) => { barcode.value = code; }) }, '読み取る'))),
      h('div', { class: 'full' }, h('label', {}, 'よく買うお店（最初に選んだお店がメイン）'), storeBox),
      field('カテゴリ', category, 'full'),
      field('メモ', note, 'full'),
      existing ? h('label', { class: 'full check' }, archived, ' 非表示にする（買わなくなった商品）') : null),
    h('div', { class: 'bar end' }, h('button', { class: 'primary', onClick: save }, '保存')));
  if (!existing) name.focus();
}
