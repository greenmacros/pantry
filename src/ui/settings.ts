// 設定: a menu of subpages — stores, alert timing, theme, members, hidden products, data, app.
import { parseShoppingList, normalizeName } from '../core/importList';
import type { Store } from '../data/store';
import { confirmSheet, field, h, numInput, parseNum, sheet, toast, fill, add } from './dom';
import { editProduct } from './product';
import { SLOTS, SLOT_NAMES, storeSlot, tint } from './colors';
import { addStoreDialog } from './stores';
import { grip, sortable } from './sortable';
import { getTheme, setTheme, type Theme } from './theme';
import { APP_VERSION, BUILD_ID, applyWaitingUpdate, canPromptInstall, checkForUpdates, isIOS, isStandalone, promptInstall } from './pwa';

type Page = 'menu' | 'stores' | 'notify' | 'display' | 'members' | 'hidden' | 'data' | 'app';
let page: Page = 'menu';

const PAGES: { id: Exclude<Page, 'menu'>; title: string }[] = [
  { id: 'stores', title: 'お店' },
  { id: 'notify', title: '通知のタイミング' },
  { id: 'display', title: '表示' },
  { id: 'members', title: 'ふたりで使う' },
  { id: 'hidden', title: '非表示の商品' },
  { id: 'data', title: 'データ' },
  { id: 'app', title: 'アプリとアカウント' },
];

export function renderSettings(store: Store, root: HTMLElement, signOut: () => void) {
  const go = (p: Page) => { page = p; renderSettings(store, root, signOut); window.scrollTo(0, 0); };
  if (page === 'menu') { fill(root, menu(store, go)); return; }
  const title = PAGES.find((x) => x.id === page)!.title;
  const body: Record<Exclude<Page, 'menu'>, () => (HTMLElement | null)[]> = {
    stores: () => [h('p', { class: 'muted' }, '買い物リストはこの順番でお店ごとに並びます。つまみをドラッグして並べ替え。'), card(storesEditor(store))],
    notify: () => notifyPage(store),
    display: () => displayPage(),
    members: () => membersPage(store),
    hidden: () => hiddenPage(store),
    data: () => [card(h('h3', {}, '取り込み'), h('p', { class: 'muted' }, 'メモアプリの買い物リストを貼り付けて、商品とお店をまとめて登録します。'),
        h('button', { class: 'tonal', onClick: () => importDialog(store) }, 'リストを取り込む…')),
      card(h('h3', {}, '書き出し'), h('p', { class: 'muted' }, '在庫と履歴をCSV（Excel・Numbersで開けます）で保存します。'),
        h('button', { onClick: () => exportCsv(store) }, 'CSVで書き出す'))],
    app: () => [card(appBox()),
      card(h('h3', {}, 'アカウント'), h('p', {}, store.session.email), h('p', { class: 'muted' }, `バージョン ${APP_VERSION} (${BUILD_ID})`),
        h('button', { class: 'danger', onClick: async () => { if (await confirmSheet('ログアウトしますか？', 'ログアウト')) signOut(); } }, 'ログアウト'))],
  };
  fill(root,
    h('div', { class: 'subpage-head' }, h('button', { class: 'back', onClick: () => go('menu') }, '‹ 設定'), h('h2', {}, title)),
    ...body[page]());
}

const card = (...kids: (HTMLElement | null)[]) => h('section', { class: 'card section' }, ...kids);

function menu(store: Store, go: (p: Page) => void): HTMLElement {
  const hh = store.household;
  const hidden = [...store.products.values()].filter((p) => p.archived).length;
  const summary: Record<Exclude<Page, 'menu'>, string> = {
    stores: `${store.allStores().length}店`,
    notify: `${hh.lead_days}日前に通知・${hh.cover_days}日分`,
    display: { auto: '自動', light: 'ライト', dark: 'ダーク' }[getTheme()],
    members: `${store.members.length}人`,
    hidden: hidden ? `${hidden}件` : 'なし',
    data: '取り込み・書き出し',
    app: store.session.email,
  };
  return h('div', { class: 'menu card' }, PAGES.map((p) => h('button', { class: 'menu-row', onClick: () => go(p.id) },
    h('span', { class: 'menu-title' }, p.title), h('span', { class: 'menu-sum' }, summary[p.id]), h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'))));
}

function notifyPage(store: Store) {
  const hh = store.household;
  const lead = numInput(hh.lead_days, { min: 0, max: 60, step: 1 });
  const cover = numInput(hh.cover_days, { min: 1, max: 120, step: 1 });
  const save = () => {
    const l = parseNum(lead.value), c = parseNum(cover.value);
    if (l === null || c === null || l < 0 || l > 60 || c < 1 || c > 120) { toast('日数を確認してください'); return; }
    store.dispatch({ type: 'household.update', id: hh.id, fields: { lead_days: Math.round(l), cover_days: Math.round(c) } });
    toast('保存しました');
  };
  return [card(
    field('なくなる何日前に「そろそろ」にする', lead),
    h('p', { class: 'muted' }, '使うペースから計算した「なくなる日」がこの日数以内になると、買い物リストに入ります。'),
    field('1回の買い物で何日分買う', cover),
    h('p', { class: 'muted' }, '「購入した」で最初に入る数（目安）の計算に使います。'),
    h('div', { class: 'bar end' }, h('button', { class: 'primary', onClick: save }, '保存')))];
}

function displayPage() {
  const opts: [Theme, string, string][] = [['auto', '自動', 'iPhoneの設定に合わせる'], ['light', 'ライト', '明るい表示'], ['dark', 'ダーク', '暗い表示']];
  const box = h('div', { class: 'choice-list', role: 'radiogroup', 'aria-label': 'テーマ' });
  const draw = () => fill(box, ...opts.map(([v, label, sub]) => h('button', { class: 'choice', role: 'radio', 'aria-checked': String(getTheme() === v),
    onClick: () => { setTheme(v); draw(); } }, h('span', { class: `theme-swatch t-${v}`, 'aria-hidden': 'true' }), h('span', { class: 'item-text' }, h('span', { class: 'nm' }, label), h('span', { class: 'muted' }, sub)))));
  draw();
  return [card(h('h3', {}, 'テーマ'), box)];
}

function membersPage(store: Store) {
  const hh = store.household;
  const me = store.members.find((m) => m.user_id === store.session.userId);
  const isOwner = me?.role === 'owner';
  const myName = h('input', { type: 'text', value: me?.display_name ?? '', maxlength: 40, 'aria-label': '自分の表示名' });
  return [
    card(h('h3', {}, 'メンバー'),
      h('ul', { class: 'plain' }, store.members.map((m) => h('li', { class: 'row-between' },
        h('span', {}, m.display_name || '（名前なし）', m.user_id === store.session.userId ? h('span', { class: 'muted' }, '（自分）') : null),
        isOwner && m.user_id !== store.session.userId ? h('button', { class: 'ghost danger', onClick: async () => {
          if (await confirmSheet(`${m.display_name || 'このメンバー'} を外しますか？`, '外す', true)) {
            await store.backend.removeMember(hh.id, m.user_id).then(() => store.reload()).catch((e) => toast(String(e.message ?? e)));
          }
        } }, '外す') : null))),
      isOwner && !store.backend.demo ? h('div', { class: 'bar' }, h('button', { class: 'primary', onClick: () => invite(store) }, 'パートナーを招待…')) : null,
      store.backend.demo ? h('p', { class: 'muted' }, 'デモモードではこの端末だけに保存されます。') : null),
    card(h('h3', {}, '自分の表示名'), h('p', { class: 'muted' }, '履歴に「誰が」記録したかとして表示されます。'),
      h('div', { class: 'inline' }, myName,
        h('button', { onClick: () => store.backend.updateDisplayName(hh.id, myName.value.trim()).then(() => { toast('保存しました'); return store.reload(); }).catch((e) => toast(String(e.message ?? e))) }, '保存'))),
  ];
}

function hiddenPage(store: Store) {
  const hidden = [...store.products.values()].filter((p) => p.archived);
  return [card(hidden.length
    ? h('ul', { class: 'plain' }, hidden.map((p) => h('li', { class: 'row-between' }, h('span', {}, p.name),
        h('span', {}, h('button', { class: 'text-btn', onClick: () => editProduct(store, p) }, '編集'),
          h('button', { class: 'text-btn', onClick: () => store.saveProduct({ ...p, archived: false }) }, '戻す')))))
    : h('p', { class: 'muted' }, '非表示の商品はありません。商品の「編集」から非表示にできます。'))];
}

/* ---------- stores ---------- */

function storesEditor(store: Store): HTMLElement {
  const box = h('div', {});
  let list: HTMLElement;
  const draw = () => {
    const stores = store.allStores();
    const used = (s: string) => [...store.products.values()].filter((p) => !p.archived && p.stores.includes(s)).length;
    const save = (next: string[]) => store.dispatch({ type: 'household.update', id: store.householdId, fields: { stores: next } });
    fill(box,
      list = h('ul', { class: 'store-list' }, stores.map((s) => h('li', { style: tint(storeSlot(store.household, stores, s)), 'data-id': s },
        grip(s),
        h('span', { class: 'store-swatch', 'aria-hidden': 'true' }),
        h('span', { class: 'store-li-name' }, s, h('span', { class: 'muted' }, `${used(s)}品`)),
        h('button', { class: 'text-btn', onClick: () => editStore(store, s, draw) }, '編集')))),
      h('div', { class: 'bar' }, h('button', { class: 'tonal', onClick: () => addStoreDialog(store, () => draw()) }, '＋ お店を追加')));
    sortable(list, { item: 'li', onEnd: (ids) => { save(ids); draw(); } });
  };
  draw();
  return box;
}

function editStore(store: Store, from: string, after: () => void) {
  const sh = sheet('お店を編集');
  const input = h('input', { type: 'text', value: from, maxlength: 40, 'aria-label': 'お店の名前' });
  let slot = storeSlot(store.household, store.allStores(), from);
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': '色' });
  const drawSwatches = () => fill(swatches, ...[...Array(SLOTS).keys()].map((i) => h('button', {
    type: 'button', class: 'swatch', role: 'radio', style: tint(i), 'aria-checked': String(i === slot), 'aria-label': SLOT_NAMES[i],
    onClick: () => { slot = i; drawSwatches(); },
  })));
  drawSwatches();
  const save = () => {
    const to = input.value.trim() || from;
    if (to !== from) {
      for (const p of store.products.values()) {
        if (p.stores.includes(from)) store.saveProduct({ ...p, stores: [...new Set(p.stores.map((x) => (x === from ? to : x)))] });
      }
    }
    const colors = { ...store.household.store_colors };
    delete colors[from];
    colors[to] = slot;
    store.dispatch({ type: 'household.update', id: store.householdId, fields: {
      stores: [...new Set(store.allStores().map((x) => (x === from ? to : x)))].filter((x) => x !== from || to === from),
      store_colors: colors,
    } });
    sh.close();
    after();
  };
  const remove = async () => {
    if (!(await confirmSheet(`「${from}」を削除しますか？商品からもこのお店が外れます。`, '削除', true))) return;
    for (const p of store.products.values()) if (p.stores.includes(from)) store.saveProduct({ ...p, stores: p.stores.filter((x) => x !== from) });
    const colors = { ...store.household.store_colors };
    delete colors[from];
    store.dispatch({ type: 'household.update', id: store.householdId, fields: { stores: store.allStores().filter((x) => x !== from), store_colors: colors } });
    sh.close();
    after();
  };
  add(sh.body, h('label', {}, '名前', input), h('label', {}, '色'), swatches,
    h('div', { class: 'bar between' }, h('button', { class: 'danger', onClick: () => { void remove(); } }, '削除'), h('button', { class: 'primary', onClick: save }, '保存')));
}

/* ---------- import ---------- */

export function importDialog(store: Store) {
  const sh = sheet('リストを取り込む');
  const ta = h('textarea', { rows: 10, placeholder: 'コストコ\n柔軟剤\nバナナ\n\n薬局\n- [ ] 豆乳\n- [x] ゴミ袋' });
  const addNeeded = h('input', { type: 'checkbox', checked: true });
  const preview = h('div', { class: 'preview' });
  let parsed = parseShoppingList('');

  const draw = () => {
    parsed = parseShoppingList(ta.value, store.allStores());
    const existing = new Map([...store.products.values()].map((p) => [normalizeName(p.name), p]));
    const fresh = parsed.items.filter((i) => !existing.has(normalizeName(i.name)));
    const merged = parsed.items.length - fresh.length;
    const needed = parsed.items.filter((i) => i.needed).length;
    fill(preview, 
      parsed.items.length ? h('p', {}, `お店 ${parsed.stores.length}件 · 新しい商品 ${fresh.length}件${merged ? ` · 登録済み ${merged}件（お店だけ追加）` : ''}`) : h('p', { class: 'muted' }, 'お店の名前の下に商品を1行ずつ。お店の間は空行で区切ります。'),
      parsed.stores.length ? h('div', { class: 'chips' }, parsed.stores.map((s) => h('span', { class: 'pill' }, `${s} ${parsed.items.filter((i) => i.stores.includes(s)).length}`))) : null,
      needed ? h('label', { class: 'check' }, addNeeded, ` 未チェック（- [ ]）の ${needed}件を買い物リストに入れる`) : null);
  };
  ta.addEventListener('input', draw);

  const run = () => {
    if (!parsed.items.length) return;
    // stores first, in the order of the pasted list, so products don't append them in their own order
    const missing = parsed.stores.filter((s) => !store.household.stores.includes(s));
    if (missing.length) store.dispatch({ type: 'household.update', id: store.householdId, fields: { stores: [...store.household.stores, ...missing] } });
    const existing = new Map([...store.products.values()].map((p) => [normalizeName(p.name), p]));
    let created = 0;
    for (const item of parsed.items) {
      const p = existing.get(normalizeName(item.name));
      const id = p?.id ?? crypto.randomUUID();
      if (p) {
        const stores = [...new Set([...p.stores, ...item.stores])];
        if (stores.length !== p.stores.length) store.saveProduct({ ...p, stores, archived: false });
      } else {
        created++;
        store.saveProduct({ id, household_id: store.householdId, name: item.name, barcode: null, category: '', location: '', unit: '個',
          stores: item.stores, min_qty: 1, target_qty: null, note: '', archived: false });
      }
      if (item.needed && addNeeded.checked && !store.shopping.some((s) => s.product_id === id)) {
        store.addShoppingItem({ product_id: id, name: item.name });
      }
    }
    sh.close();
    toast(`${created}件の商品を追加しました`);
  };

  add(sh.body, h('p', { class: 'muted' }, 'メモアプリの買い物リストをそのまま貼り付けてください。同じ商品が複数のお店にあれば1つにまとめます。取り込んだ商品は「在庫未確認」から始まります。'),
    ta, preview, h('div', { class: 'bar end' }, h('button', { class: 'primary', onClick: run }, '取り込む')));
  draw();
  ta.focus();
}

/* ---------- invite ---------- */

async function invite(store: Store) {
  const sh = sheet('パートナーを招待');
  add(sh.body, h('p', { class: 'muted' }, '招待リンクを作っています…'));
  try {
    const token = await store.backend.createInvite(store.householdId);
    const url = `${location.origin}${location.pathname}#invite=${token}`;
    const text = '買い物・在庫アプリに招待します';
    fill(sh.body, 
      h('p', {}, 'このリンクをパートナーに送ってください（LINEなど）。7日間有効・1回だけ使えます。'),
      h('input', { type: 'text', readonly: true, value: url, onFocus: (e: Event) => (e.target as HTMLInputElement).select() }),
      h('div', { class: 'bar end' },
        'share' in navigator ? h('button', { onClick: () => navigator.share({ title: 'Pantry', text, url }).catch(() => {}) }, '共有…') : null,
        h('button', { class: 'primary', onClick: () => navigator.clipboard.writeText(url).then(() => toast('コピーしました')).catch(() => toast('コピーできませんでした')) }, 'コピー')));
  } catch (e) {
    fill(sh.body, h('p', { class: 'error' }, `招待リンクを作れませんでした: ${(e as Error).message}`));
  }
}

/* ---------- export ---------- */

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function exportCsv(store: Store) {
  const products = [...store.products.values()];
  const name = new Map(products.map((p) => [p.id, p.name]));
  const lines = [
    ['商品', '日時', '種類', '数量', '金額', 'お店'].join(','),
    ...store.events.map((e) => [name.get(e.product_id), e.created_at, e.kind, e.delta, e.price, e.store].map(csvCell).join(',')),
  ];
  const stock = [
    ['商品', '在庫', '単位', 'お店', 'カテゴリ', '場所', 'バーコード'].join(','),
    ...products.map((p) => [p.name, store.qty(p.id), p.unit, p.stores.join('/'), p.category, p.location, p.barcode].map(csvCell).join(',')),
  ];
  download(`pantry-history-${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + lines.join('\n'));
  download(`pantry-stock-${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + stock.join('\n'));
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- install & update ---------- */

function appBox(): HTMLElement {
  const box = h('div', {});
  const status = h('p', { class: 'muted' });
  const draw = () => {
    fill(box, 
      isStandalone() ? h('p', { class: 'muted' }, 'アプリとして使用中です。')
        : canPromptInstall() ? h('button', { onClick: () => promptInstall().then(draw) }, 'ホーム画面に追加')
          : h('p', { class: 'muted' }, isIOS() ? 'iPhone: Safariの共有ボタン →「ホーム画面に追加」でアプリになります。' : 'ブラウザのメニューから「アプリをインストール」でアプリになります。'),
      h('div', { class: 'bar' }, h('button', { onClick: async () => {
        status.textContent = '確認中…';
        const r = await checkForUpdates();
        if (r === 'ready') { fill(status, '新しいバージョンがあります。', h('button', { class: 'ghost', onClick: applyWaitingUpdate }, '更新')); }
        else status.textContent = r === 'latest' ? '最新版です。' : r === 'offline' ? 'オフラインのため確認できません。' : '更新の確認は公開版でのみ動きます。';
      } }, '更新を確認')), status);
  };
  draw();
  return box;
}
