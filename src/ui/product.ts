// Product detail sheet, product form, and the purchase / count dialogs.
import { KIND_LABEL, CATEGORIES, LOCATIONS, STATUS, UNITS, dateShort, daysLeftText, qtyFmt, rateText, relTime, yen } from '../core/format';
import { monthlyCost, priceStats } from '../core/spending';
import type { Product, ProductInput } from '../core/types';
import type { Store } from '../data/store';
import { confirmSheet, datalist, field, h, numInput, parseNum, sheet, toast, fill, add } from './dom';
import { scan } from './scanner';
import { storeSlot, storeTag, tint } from './colors';
import { addStoreDialog } from './stores';

/** −1 / +1 with an undo toast. */
export function quickChange(store: Store, p: Product, delta: number) {
  const e = store.addEvent(p.id, delta, delta < 0 ? 'consume' : 'adjust');
  if (!e) return;
  toast(`${p.name} ${delta > 0 ? '+' : '−'}${Math.abs(delta)}`, { label: '元に戻す', fn: () => store.dispatch({ type: 'event.delete', id: e.id }) });
}

/* ---------- detail ---------- */

export function openProduct(store: Store, id: string) {
  const sh = sheet('');
  const render = () => {
    const p = store.products.get(id);
    if (!p) { sh.close(); return; }
    const q = store.qty(id);
    const f = store.forecast(id);
    const events = store.eventsOf(id);
    const stats = priceStats(events);
    const cost = monthlyCost(f.rate, stats);
    const st = STATUS[f.status];
    (sh.el.querySelector('.sheet-head h2') as HTMLElement).textContent = p.name;
    const who = (uid: string | null) => store.members.find((m) => m.user_id === uid)?.display_name || '';
    const canUndo = (e: (typeof events)[number]) => e.user_id === store.session.userId && Date.now() - new Date(e.created_at).getTime() < 86_400_000;

    fill(sh.body, 
      h('div', { class: 'qty-hero' },
        h('button', { class: 'round', 'aria-label': '1つ減らす', onClick: () => quickChange(store, p, -1) }, '−'),
        h('div', {}, h('div', { class: 'big' }, f.status === 'unknown' ? '?' : qtyFmt(q), h('small', {}, p.unit)),
          h('div', { class: `state-pill st-${f.status}` }, st.label)),
        h('button', { class: 'round', 'aria-label': '1つ増やす', onClick: () => quickChange(store, p, 1) }, '+')),
      h('div', { class: 'facts-grid' },
        fact('なくなる目安', f.runOut ? `${daysLeftText(f.daysLeft)}（${dateShort(f.runOut)}）` : '記録が増えると表示'),
        fact('使うペース', rateText(f.rate, p.unit) || '—'),
        fact('平均単価', stats ? `${yen(stats.avgUnit)}/${p.unit}` : '—'),
        fact('最安', stats ? `${yen(stats.minUnit)}${stats.minStore ? `（${stats.minStore}）` : ''}` : '—'),
        fact('月の目安', cost !== null ? yen(cost) : '—'),
        h('div', {}, h('div', { class: 'muted' }, '買う店'), h('div', { class: 'tags' }, p.stores.length ? p.stores.map((x) => storeTag(store.household, store.allStores(), x)) : '未設定'))),
      h('div', { class: 'actions' },
        h('button', { class: 'primary', onClick: () => purchaseDialog(store, p) }, '購入した'),
        h('button', { onClick: () => countDialog(store, p) }, '数えた'),
        h('button', { disabled: q <= 0, onClick: () => { const e = store.addEvent(p.id, -q, 'consume'); if (e) toast(`${p.name} 使い切り`, { label: '元に戻す', fn: () => store.dispatch({ type: 'event.delete', id: e.id }) }); } }, '使い切った'),
        h('button', { disabled: q <= 0, onClick: () => discardDialog(store, p) }, '捨てた'),
        h('button', { onClick: () => addToShopping(store, p) }, '買い物リストへ'),
        h('button', { onClick: () => editProduct(store, p) }, '編集')),
      h('div', { class: 'barcode-row' },
        h('span', { class: 'muted' }, 'バーコード'),
        h('span', { class: 'barcode-val' }, p.barcode ?? '未登録'),
        h('button', { class: p.barcode ? 'text-btn' : 'tonal', onClick: () => scan((code) => assignBarcode(store, p, code)) }, p.barcode ? '読み直す' : 'バーコードを登録')),
      p.note ? h('p', { class: 'muted' }, p.note) : null,
      h('div', { class: 'section' }, h('h3', {}, '履歴'),
        events.length ? h('ul', { class: 'history' }, events.slice(-30).reverse().map((e) =>
          h('li', {},
            h('span', { class: `kind k-${e.kind}` }, KIND_LABEL[e.kind]),
            h('span', { class: 'delta' }, `${e.delta > 0 ? '+' : ''}${qtyFmt(e.delta)}`),
            h('span', { class: 'muted grow' }, [e.price !== null ? yen(e.price) : '', e.store ?? '', who(e.user_id)].filter(Boolean).join(' · ')),
            h('span', { class: 'muted' }, relTime(e.created_at)),
            canUndo(e) ? h('button', { class: 'ghost small', 'aria-label': '取り消す', onClick: () => store.dispatch({ type: 'event.delete', id: e.id }) }, '取消') : null)))
          : h('p', { class: 'muted' }, 'まだ記録がありません。「数えた」で今の在庫を入れると予測が始まります。')),
    );
  };
  const off = store.subscribe(render);
  const observer = new MutationObserver(() => { if (!sh.el.isConnected) { off(); observer.disconnect(); } });
  observer.observe(document.body, { childList: true });
  render();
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

/* ---------- dialogs ---------- */

/** Records a purchase. Removes the product from the manual shopping list. */
export function purchaseDialog(store: Store, p: Product, preferStore?: string, onDone?: () => void) {
  const f = store.forecast(p.id);
  const sh = sheet(`購入: ${p.name}`);
  const qty = numInput(f.suggestedQty, { min: 0.01 });
  const price = numInput(null, { placeholder: '任意' });
  const stores = [...new Set([...p.stores, ...store.allStores()])];
  const NEW = '__new__';
  const where = h('select', {}, h('option', { value: '' }, '—'), stores.map((s) => h('option', { value: s }, s)), h('option', { value: NEW }, '＋ お店を追加…'));
  where.value = preferStore ?? p.stores[0] ?? '';
  let lastWhere = where.value;
  where.addEventListener('change', () => {
    if (where.value !== NEW) { lastWhere = where.value; return; }
    where.value = lastWhere;
    addStoreDialog(store, (name) => {
      where.insertBefore(h('option', { value: name }, name), where.lastElementChild);
      where.value = lastWhere = name;
      // a store you just bought it at is a store it can be bought at
      if (!p.stores.includes(name)) store.saveProduct({ ...p, stores: [...p.stores, name] });
    });
  });
  const stats = priceStats(store.eventsOf(p.id));
  add(sh.body, 
    h('div', { class: 'grid' },
      field(`数量（${p.unit}）`, qty), field('合計金額（円）', price),
      field('お店', where, 'full')),
    stats ? h('p', { class: 'muted' }, `いつもの単価 ${yen(stats.avgUnit)}/${p.unit}${stats.minStore ? `・最安 ${yen(stats.minUnit)}（${stats.minStore}）` : ''}`) : null,
    h('div', { class: 'bar end' }, h('button', { class: 'primary', onClick: () => {
      const n = parseNum(qty.value);
      if (!n || n <= 0) { qty.focus(); return; }
      store.addEvent(p.id, n, 'purchase', { price: parseNum(price.value), store: where.value && where.value !== NEW ? where.value : null });
      for (const item of store.shopping.filter((s) => s.product_id === p.id)) store.dispatch({ type: 'shopping.delete', id: item.id });
      toast(`${p.name} +${qtyFmt(n)}`);
      sh.close();
      onDone?.();
    } }, '記録する')));
  qty.select();
}

export function countDialog(store: Store, p: Product) {
  const sh = sheet(`数えた: ${p.name}`);
  const input = numInput(store.forecast(p.id).status === 'unknown' ? null : store.qty(p.id));
  add(sh.body, field(`今ある数（${p.unit}）`, input),
    h('p', { class: 'muted' }, '差分は「数え直し」として記録され、使ったペースの計算には入りません。'),
    h('div', { class: 'bar end' }, h('button', { class: 'primary', onClick: () => {
      const n = parseNum(input.value);
      if (n === null || n < 0) { input.focus(); return; }
      if (n === 0 && store.qty(p.id) === 0 && store.forecast(p.id).status === 'unknown') {
        // the only way to say "I have none" for a product with no history: buy it
        addToShopping(store, p);
      } else store.setCount(p.id, n);
      sh.close();
    } }, '保存')));
  input.focus();
}

function discardDialog(store: Store, p: Product) {
  const sh = sheet(`捨てた: ${p.name}`);
  const input = numInput(1, { min: 0.01 });
  add(sh.body, field(`数量（${p.unit}）`, input), h('p', { class: 'muted' }, '期限切れなど。使ったペースにも含めます。'),
    h('div', { class: 'bar end' }, h('button', { class: 'primary', onClick: () => {
      const n = parseNum(input.value);
      if (!n || n <= 0) return;
      store.addEvent(p.id, -Math.min(n, Math.max(store.qty(p.id), n)), 'discard');
      sh.close();
    } }, '記録する')));
}

/* ---------- form ---------- */

export function newProduct(store: Store, init: Partial<ProductInput> = {}) {
  editProduct(store, null, init);
}

export function editProduct(store: Store, existing: Product | null, init: Partial<ProductInput> = {}) {
  const base: ProductInput = existing
    ? { id: existing.id, household_id: existing.household_id, name: existing.name, barcode: existing.barcode, category: existing.category, location: existing.location, unit: existing.unit, stores: [...existing.stores], min_qty: existing.min_qty, target_qty: existing.target_qty, note: existing.note, archived: existing.archived, sort_order: existing.sort_order }
    : { id: crypto.randomUUID(), household_id: store.householdId, name: '', barcode: null, category: '', location: '', unit: '個', stores: [], min_qty: 1, target_qty: null, note: '', archived: false, ...init };
  const sh = sheet(existing ? '商品を編集' : '商品を追加');
  const name = h('input', { type: 'text', value: base.name, required: true, maxlength: 80, autocomplete: 'off' });
  const barcode = h('input', { type: 'text', value: base.barcode ?? '', inputmode: 'numeric', maxlength: 64, placeholder: '任意' });
  const unit = h('input', { type: 'text', value: base.unit, list: 'dl-units', maxlength: 10 });
  const category = h('input', { type: 'text', value: base.category, list: 'dl-cats', maxlength: 30 });
  const location = h('input', { type: 'text', value: base.location, list: 'dl-locs', maxlength: 30 });
  const minQty = numInput(base.min_qty);
  const target = numInput(base.target_qty, { placeholder: '任意' });
  const count = numInput(null, { placeholder: '空欄 = 未確認' });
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
      ...base, name: n, barcode: code, unit: unit.value.trim() || '個', category: category.value.trim(), location: location.value.trim(),
      stores: order.filter((s) => chosen.has(s)), min_qty: parseNum(minQty.value) ?? 0, target_qty: parseNum(target.value) || null,
      note: note.value.trim(), archived: archived.checked,
    };
    store.saveProduct(fields);
    const c = parseNum(count.value);
    if (!existing && c !== null && c > 0) store.addEvent(fields.id, c, 'adjust');
    sh.close();
    toast(existing ? '保存しました' : `${n} を追加しました`);
  };

  add(sh.body, 
    datalist('dl-units', UNITS), datalist('dl-cats', [...new Set([...CATEGORIES, ...[...store.products.values()].map((p) => p.category).filter(Boolean)])]),
    datalist('dl-locs', [...new Set([...LOCATIONS, ...[...store.products.values()].map((p) => p.location).filter(Boolean)])]),
    h('div', { class: 'grid' },
      field('名前 *', name, 'full'),
      h('label', { class: 'full' }, 'バーコード', h('div', { class: 'inline' }, barcode,
        h('button', { type: 'button', class: 'tonal', onClick: () => scan((code) => { barcode.value = code; }) }, '読み取る'))),
      h('div', { class: 'full' }, h('label', {}, 'よく買うお店（最初に選んだお店がメイン）'), storeBox),
      field('単位', unit), field('置き場所', location),
      field('カテゴリ', category, 'full'),
      field('この数以下で通知', minQty), field('買うときの目標数', target),
      existing ? null : field('今ある数', count, 'full'),
      field('メモ', note, 'full'),
      existing ? h('label', { class: 'full check' }, archived, ' 非表示にする（使わなくなった商品）') : null),
    h('div', { class: 'bar end' }, h('button', { class: 'primary', onClick: save }, '保存')));
  if (!existing) name.focus();
}

export async function confirmDeleteShopping(name: string) {
  return confirmSheet(`「${name}」をリストから消しますか？`, '消す');
}
