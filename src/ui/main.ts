import './style.css';
import { applyTheme } from './theme';
import type { Backend } from '../data/backend';
import { createBackend } from '../data/config';
import type { KV } from '../data/memoryBackend';
import { Store } from '../data/store';
import { h, isSubmitKey, toast, fill } from './dom';
import { renderHistory } from './history';
import { renderProducts } from './products';
import { registerSW } from './pwa';
import { renderSettings } from './settings';
import { isDragging, onDragEnd } from './sortable';
import { needCount, renderShopping } from './shopping';

type Tab = 'shopping' | 'products' | 'history' | 'settings';
const TABS: [Tab, string][] = [['shopping', '買い物'], ['products', '商品'], ['history', '記録'], ['settings', '設定']];

const storage: KV | null = (() => { try { return window.localStorage; } catch { return null; } })();
const INVITE_KEY = 'pantry:invite';
const EMAIL_KEY = 'pantry:email';
const lastHouseKey = (uid: string) => `pantry:household:${uid}`;
const get = (k: string) => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
const set = (k: string, v: string | null) => { try { if (v === null) storage?.removeItem(k); else storage?.setItem(k, v); } catch { /* ignore */ } };

applyTheme();
const app = document.getElementById('app')!;
let store: Store | null = null;

/* ---------- boot ---------- */

export async function boot(backend: Backend = createBackend(storage)) {
  // an invite link: remember the token through the sign-in step
  const m = /#invite=([0-9a-f]{64})/.exec(location.hash);
  if (m) { set(INVITE_KEY, m[1]); history.replaceState(null, '', location.pathname + location.search); }

  backend.onAuthChange((s) => {
    if (s && !store) void enter(backend);
    if (!s && store) { store.stop(); store = null; renderLogin(backend); }
  });
  if (await backend.getSession()) await enter(backend);
  else renderLogin(backend);
}

let entering = false;
async function enter(backend: Backend) {
  if (entering || store) return;
  entering = true;
  try {
    const session = (await backend.getSession())!;
    let householdId = get(lastHouseKey(session.userId));
    try {
      const invite = get(INVITE_KEY);
      if (invite) {
        try {
          householdId = await backend.acceptInvite(invite, session.email.split('@')[0]);
          toast('招待を受け入れました');
        } catch (e) {
          toast(`招待リンクが使えませんでした: ${(e as Error).message}`);
        }
        set(INVITE_KEY, null);
      }
      const houses = await backend.myHouseholds();
      if (!houses.some((x) => x.id === householdId)) householdId = houses[0]?.id ?? null;
      // just the two of us: the first sign-in creates the household, no setup screen
      if (!householdId) householdId = (await backend.createHousehold('我が家', session.email.split('@')[0])).id;
    } catch (e) {
      // offline: fall back to the household used last time, served from the cache
      if (!householdId) { renderMessage('接続できませんでした。オンラインで開き直してください。', () => location.reload()); return; }
    }
    set(lastHouseKey(session.userId), householdId);
    const st = new Store(backend, session, storage, householdId);
    try {
      await st.start();
    } catch (e) {
      renderMessage(`読み込めませんでした: ${(e as Error).message}`, () => location.reload());
      return;
    }
    store = st;
    renderShell(st, backend);
  } finally {
    entering = false;
  }
}

function renderMessage(text: string, retry: () => void) {
  fill(app, h('main', { class: 'center-page' }, h('p', {}, text), h('button', { onClick: retry }, '再読み込み')));
}

/* ---------- sign in ---------- */

function renderLogin(backend: Backend) {
  let mode: 'login' | 'signup' = get(EMAIL_KEY) ? 'login' : 'signup';
  const email = h('input', { type: 'email', autocomplete: 'email', placeholder: 'メールアドレス', value: get(EMAIL_KEY) ?? '', 'aria-label': 'メールアドレス' });
  const password = h('input', { type: 'password', placeholder: 'パスワード（8文字以上）', minlength: 8, 'aria-label': 'パスワード' });
  const msg = h('p', { class: 'form-msg', 'aria-live': 'polite' });
  const submit = h('button', { class: 'primary big-btn' });
  const seg = h('div', { class: 'seg wide' });

  const draw = () => {
    password.setAttribute('autocomplete', mode === 'login' ? 'current-password' : 'new-password');
    submit.textContent = mode === 'login' ? 'ログイン' : '登録してはじめる';
    fill(seg, ...([['login', 'ログイン'], ['signup', '新規登録']] as const).map(([m, label]) =>
      h('button', { 'aria-pressed': String(mode === m), onClick: () => { mode = m; msg.textContent = ''; draw(); } }, label)));
  };
  const go = async () => {
    if (backend.demo) { await backend.signIn('', ''); return; }
    const e = email.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(e)) { email.focus(); msg.textContent = 'メールアドレスを確認してください'; return; }
    if (password.value.length < 8) { password.focus(); msg.textContent = 'パスワードは8文字以上です'; return; }
    submit.disabled = true;
    msg.textContent = '';
    try {
      set(EMAIL_KEY, e);
      if (mode === 'signup') await backend.signUp(e, password.value);
      else await backend.signIn(e, password.value);
    } catch (err) {
      msg.textContent = (err as Error).message;
    } finally { submit.disabled = false; }
  };
  submit.addEventListener('click', () => { void go(); });
  for (const el of [email, password]) el.addEventListener('keydown', (e) => { if (isSubmitKey(e)) void go(); });
  draw();

  fill(app, h('main', { class: 'login' },
    h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('h1', {}, 'Pantry')),
    h('p', { class: 'lede' }, '家の買い物リストを、ふたりで。'),
    get(INVITE_KEY) ? h('p', { class: 'note' }, '招待を受け取りました。登録またはログインすると参加します。') : null,
    backend.demo
      ? h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'サーバー未設定のため、この端末だけで動くデモモードです。'),
          h('button', { class: 'primary big-btn', onClick: () => { void go(); } }, 'デモを始める'))
      : h('div', { class: 'stack' }, seg, email, password, submit, msg)));
}

/* ---------- shell ---------- */

function renderShell(st: Store, backend: Backend) {
  // opening the app lands on the shopping list; a reload keeps the tab you were on (#hash)
  let tab: Tab = (location.hash.slice(1) as Tab) || 'shopping';
  if (!TABS.some(([t]) => t === tab)) tab = 'shopping';
  const view = h('main', { id: 'view' });
  const sync = h('span', { class: 'sync' });
  const nav = h('nav', { class: 'tabs' });
  const title = h('h1', {});

  let composing = false; // a Japanese conversion is in progress in this view
  const go = (t: Tab) => { composing = false; tab = t; history.replaceState(null, '', `#${t}`); draw(); window.scrollTo(0, 0); };

  const draw = () => {
    title.textContent = st.household.name;
    const pending = st.pendingCount();
    sync.className = `sync ${!st.online ? 'off' : pending ? 'pending' : 'ok'}`;
    sync.textContent = !st.online ? `オフライン${pending ? `・未送信${pending}` : ''}` : pending ? `送信中 ${pending}` : backend.demo ? 'デモ' : '同期済み';
    const count = needCount(st);
    fill(nav, ...TABS.map(([t, label]) => h('button', { 'aria-current': t === tab ? 'page' : false, onClick: () => go(t) },
      h('span', { class: 'tab-label' }, label),
      t === 'shopping' && count ? h('span', { class: 'badge', 'aria-label': `${count}件` }, String(count)) : null)));
    (navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> })[count ? 'setAppBadge' : 'clearAppBadge']?.(count)?.catch?.(() => {});

    // keep focus and caret in a text box across re-renders (e.g. typing in search while data syncs)
    const active = document.activeElement as HTMLInputElement | null;
    const label = active && view.contains(active) ? active.getAttribute('aria-label') : null;
    const sel = label ? [active!.selectionStart, active!.selectionEnd] : null;
    if (tab === 'shopping') renderShopping(st, view);
    else if (tab === 'products') renderProducts(st, view);
    else if (tab === 'history') renderHistory(st, view);
    else renderSettings(st, view, () => { st.clearCache(); void backend.signOut(); });
    if (label) {
      const again = [...view.querySelectorAll<HTMLInputElement>('input[aria-label]')].find((el) => el.getAttribute('aria-label') === label);
      again?.focus();
      if (again && sel && sel[0] !== null) try { again.setSelectionRange(sel[0], sel[1]); } catch { /* not a text input */ }
    }
    if (st.lastError) { toast(`保存できませんでした: ${st.lastError}`); st.lastError = null; }
  };

  fill(app, h('header', { class: 'top' }, title, sync), view, nav);
  // redrawing replaces the search box, which would cut off a Japanese conversion halfway: wait until it is confirmed
  view.addEventListener('compositionstart', () => { composing = true; });
  view.addEventListener('compositionend', () => { composing = false; setTimeout(redraw); });
  const redraw = () => {
    if (composing) return;
    if (isDragging()) return; // redrawn when the drag ends
    // settings holds half-typed values: don't redraw it under the person's fingers
    if (tab === 'settings' && view.contains(document.activeElement)) return;
    draw();
  };
  st.subscribe(redraw);
  onDragEnd(() => queueMicrotask(draw));
  window.addEventListener('online', () => { void st.reload().catch(() => {}); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void st.reload().catch(() => {}); });
  draw();
}

/* ---------- start ---------- */

if (!import.meta.env.VITEST) {
  void boot();
  void registerSW((apply) => toast('新しいバージョンがあります', { label: '更新', fn: apply }, 60_000));
}
