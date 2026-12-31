// App state for one signed-in household. Changes apply locally at once, go into an outbox kept in
// localStorage, and are sent to the backend in order; failures caused by the network are retried later.
import { normalizeName } from '../core/importList';
import type { Household, Member, Product, ProductFields, ProductInput, Session, ShoppingItem, StockEvent } from '../core/types';
import { BackendError, type Backend, type Change, type Op, type Snapshot } from './backend';
import type { KV } from './memoryBackend';

export const HISTORY_DAYS = 400;
const RETRY_MS = 20_000;

interface Cached { snapshot: Snapshot; outbox: Op[] }

export type SortRef = { kind: 'product' | 'item'; id: string };

export class Store {
  household!: Household;
  members: Member[] = [];
  products = new Map<string, Product>();
  events: StockEvent[] = [];
  shopping: ShoppingItem[] = [];
  outbox: Op[] = [];
  online = true;
  lastError: string | null = null;

  private listeners = new Set<() => void>();
  private flushing: Promise<void> | null = null;
  private unsubscribe: (() => void) | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private notifyQueued = false;
  /** The op being sent right now: it may already have reached the server, so it can't just be dropped. */
  private sending: Op | null = null;
  /** Counts changes confirmed by the server, to notice when a snapshot was taken before one of them. */
  private confirmed = 0;

  constructor(readonly backend: Backend, readonly session: Session, private storage: KV | null, readonly householdId: string) {}

  private get cacheKey() { return `pantry:cache:${this.session.userId}:${this.householdId}`; }

  /* ---------- lifecycle ---------- */

  /** Shows cached data immediately when there is some, then loads fresh data. Throws only if neither works. */
  async start(): Promise<void> {
    const cached = this.readCache();
    if (cached) {
      this.outbox = cached.outbox;
      this.setSnapshot(cached.snapshot);
    }
    try {
      await this.reload();
    } catch (e) {
      if (!cached) throw e;
      this.online = false;
      this.notify();
    }
    this.unsubscribe = this.backend.subscribe(this.householdId, (c) => this.onChange(c), () => { void this.reload().catch(() => {}); });
    void this.flush();
  }

  stop() {
    this.unsubscribe?.();
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  async reload(): Promise<void> {
    const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString();
    let snap: Snapshot;
    let before: number;
    let tries = 0;
    // something changed while loading: this snapshot may be older than what is on screen, so fetch again
    do {
      before = this.confirmed;
      snap = await this.backend.load(this.householdId, since);
    } while (before !== this.confirmed && ++tries < 5);
    this.online = true;
    this.setSnapshot(snap);
    this.persist();
    void this.flush();
  }

  /** Replaces data with a server snapshot, then replays what is still queued on top. */
  private setSnapshot(s: Snapshot) {
    this.household = s.household;
    this.members = s.members;
    this.products = new Map(s.products.map((p) => [p.id, p]));
    this.events = s.events.slice().sort((a, b) => a.created_at.localeCompare(b.created_at));
    this.shopping = s.shopping;
    this.replayOutbox();
    this.notify();
  }

  /** Puts this device's unsent changes back on top of data that came from the server. */
  private replayOutbox() { for (const op of this.outbox) this.applyLocal(op); }

  /* ---------- reading ---------- */

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Batched to one notification per microtask so a burst of changes renders once. */
  private notify() {
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    queueMicrotask(() => { this.notifyQueued = false; this.listeners.forEach((fn) => fn()); });
  }

  eventsOf(productId: string): StockEvent[] {
    return this.events.filter((e) => e.product_id === productId);
  }

  activeProducts(): Product[] {
    return [...this.products.values()].filter((p) => !p.archived).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  }

  /** Every purchase, newest first. */
  purchases(): StockEvent[] {
    return this.events.filter((e) => e.kind === 'purchase').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  /** product id → its most recent purchase */
  lastPurchases(): Map<string, StockEvent> {
    const out = new Map<string, StockEvent>();
    for (const e of this.purchases()) if (!out.has(e.product_id)) out.set(e.product_id, e);
    return out;
  }

  findByBarcode(code: string): Product | undefined {
    return [...this.products.values()].find((p) => p.barcode === code);
  }

  pendingCount() { return this.outbox.length; }

  /** Every store name in use, household order first, then any that only appear on products. */
  allStores(): string[] {
    const out = [...this.household.stores];
    for (const p of this.products.values()) for (const s of p.stores) if (!out.includes(s)) out.push(s);
    return out;
  }

  /* ---------- writing ---------- */

  dispatch(op: Op) {
    if (op.type === 'household.update' && op.fields.stores) op = { ...op, fields: this.pinStoreColors(op.fields) };
    // undoing an event the server never saw: just drop it from the queue
    if (op.type === 'event.delete') {
      const i = this.outbox.findIndex((o) => o.type === 'event.add' && o.event.id === op.id);
      if (i >= 0 && this.outbox[i] !== this.sending) {
        this.outbox.splice(i, 1);
        this.events = this.events.filter((e) => e.id !== op.id);
        this.persist();
        this.notify();
        return;
      }
    }
    this.applyLocal(op);
    this.outbox.push(op);
    this.persist();
    this.notify();
    void this.flush();
  }

  private applyLocal(op: Op) {
    switch (op.type) {
      case 'product.create':
        if (!this.products.has(op.product.id)) this.products.set(op.product.id, { ...op.product, rev: 0, created_at: new Date().toISOString() });
        break;
      case 'product.update': {
        const p = this.products.get(op.id);
        if (p) this.products.set(op.id, { ...p, ...op.fields });
        break;
      }
      case 'event.add':
        if (!this.events.some((e) => e.id === op.event.id)) this.events.push(op.event);
        break;
      case 'event.update':
        this.events = this.events.map((e) => (e.id === op.id ? { ...e, ...op.fields } : e));
        break;
      case 'event.delete':
        this.events = this.events.filter((e) => e.id !== op.id);
        break;
      case 'shopping.add':
        if (!this.shopping.some((s) => s.id === op.item.id)) this.shopping.push(op.item);
        break;
      case 'shopping.update':
        this.shopping = this.shopping.map((s) => (s.id === op.id ? { ...s, ...op.fields } : s));
        break;
      case 'shopping.delete':
        this.shopping = this.shopping.filter((s) => s.id !== op.id);
        break;
      case 'household.update':
        this.household = { ...this.household, ...op.fields };
        break;
    }
  }

  /** Sends queued ops one at a time, in order. Stops at the first network failure and retries later. */
  async flush(): Promise<void> {
    // one sender at a time: wait for the current one, then go again if anything is still queued
    while (this.flushing) await this.flushing;
    if (!this.outbox.length) return;
    this.flushing = this.drain().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private async drain(): Promise<void> {
    {
      while (this.outbox.length) {
        const op = this.outbox[0];
        this.sending = op;
        try {
          const res = await this.backend.apply(op);
          this.outbox.shift();
          this.confirmed++;
          if (res.product) { this.acceptProduct(res.product); this.replayOutbox(); }
          this.online = true;
        } catch (e) {
          if (e instanceof BackendError && !e.retry) {
            // the server refused it: drop it, tell the person, and resync so the screen matches reality
            this.outbox.shift();
            this.lastError = e.message;
            this.persist();
            void this.reload().catch(() => {});
            continue;
          }
          this.online = false;
          this.scheduleRetry();
          break;
        } finally {
          this.sending = null;
          this.persist();
          this.notify();
        }
      }
    }
  }

  private scheduleRetry() {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; void this.flush(); }, RETRY_MS);
  }

  /** Keeps the newest copy of a product: events bump rev, so a lower rev is stale. */
  private acceptProduct(p: Product) {
    const cur = this.products.get(p.id);
    if (!cur || p.rev >= cur.rev) this.products.set(p.id, p);
  }

  private onChange(c: Change) {
    this.confirmed++;
    switch (c.table) {
      case 'products': this.acceptProduct(c.row); break;
      case 'stock_events':
        if (c.type === 'delete') this.events = this.events.filter((e) => e.id !== c.id);
        else this.events = [...this.events.filter((e) => e.id !== c.row.id), c.row];
        break;
      case 'shopping_items':
        if (c.type === 'delete') this.shopping = this.shopping.filter((s) => s.id !== c.id);
        else if (this.shopping.some((s) => s.id === c.row.id)) this.shopping = this.shopping.map((s) => (s.id === c.row.id ? c.row : s));
        else this.shopping.push(c.row);
        break;
      case 'households': this.household = c.row; break;
      case 'household_members': void this.reload().catch(() => {}); return;
    }
    this.replayOutbox();
    this.persist();
    this.notify();
  }

  /* ---------- cache ---------- */

  private readCache(): Cached | null {
    try {
      const raw = this.storage?.getItem(this.cacheKey);
      return raw ? (JSON.parse(raw) as Cached) : null;
    } catch { return null; }
  }

  private persist() {
    if (!this.household) return;
    // the snapshot stored is the server's view; queued ops are replayed on load
    const serverEvents = this.events.filter((e) => !this.outbox.some((o) => o.type === 'event.add' && o.event.id === e.id));
    const data: Cached = {
      snapshot: { household: this.household, members: this.members, products: [...this.products.values()], events: serverEvents, shopping: this.shopping },
      outbox: this.outbox,
    };
    try { this.storage?.setItem(this.cacheKey, JSON.stringify(data)); } catch { /* full: keep working in memory */ }
  }

  clearCache() { try { this.storage?.removeItem(this.cacheKey); } catch { /* ignore */ } }

  /**
   * Stores without a saved colour take one from their position. Before the list changes (reorder, rename,
   * delete), pin every such colour so a store keeps its colour when it moves: colour follows the store.
   */
  private pinStoreColors(fields: Partial<Household>): Partial<Household> {
    const before = this.allStores();
    const next = fields.stores!;
    const colors = { ...this.household.store_colors, ...fields.store_colors };
    for (const name of new Set([...before, ...next])) {
      if (typeof colors[name] === 'number') continue;
      const i = before.includes(name) ? before.indexOf(name) : next.indexOf(name);
      colors[name] = (i < 0 ? 0 : i) % 8;
    }
    for (const name of Object.keys(colors)) if (!next.includes(name) && !before.includes(name)) delete colors[name];
    return { ...fields, store_colors: colors };
  }

  /* ---------- manual order ---------- */

  /** One past the highest position used by any product or shopping item. */
  nextSortOrder(): number {
    let max = 0;
    for (const p of this.products.values()) max = Math.max(max, p.sort_order);
    for (const s of this.shopping) max = Math.max(max, s.sort_order);
    return max + 1;
  }

  addShoppingItem(x: { product_id?: string | null; name: string; store?: string | null; qty?: number | null }): ShoppingItem {
    const item: ShoppingItem = {
      id: crypto.randomUUID(), household_id: this.householdId, product_id: x.product_id ?? null, name: x.name,
      qty: x.qty ?? null, note: '', store: x.store || null, sort_order: this.nextSortOrder(), created_at: new Date().toISOString(),
    };
    this.dispatch({ type: 'shopping.add', item });
    return item;
  }

  private keyOf(e: SortRef): number {
    return e.kind === 'product' ? this.products.get(e.id)?.sort_order ?? 0 : this.shopping.find((s) => s.id === e.id)?.sort_order ?? 0;
  }

  private setKey(e: SortRef, key: number) {
    if (this.keyOf(e) === key) return;
    if (e.kind === 'product') this.dispatch({ type: 'product.update', id: e.id, fields: { sort_order: key } });
    else this.dispatch({ type: 'shopping.update', id: e.id, fields: { sort_order: key } });
  }

  /**
   * Applies a new order to a visible subset (one store's group, a filtered list…). The subset keeps the
   * positions it already occupied on the shared number line and only swaps them around, so items outside
   * it (other stores, hidden by a filter) don't move.
   */
  reorder(entries: SortRef[]) {
    let keys = entries.map((e) => this.keyOf(e)).sort((a, b) => a - b);
    if (new Set(keys).size !== keys.length) {
      // ties (e.g. everything still at 0): spread everything out once, keeping the current order
      const all: SortRef[] = [
        ...[...this.products.values()].map((p) => ({ kind: 'product' as const, id: p.id })),
        ...this.shopping.filter((s) => !s.product_id).map((s) => ({ kind: 'item' as const, id: s.id })),
      ].sort((a, b) => this.keyOf(a) - this.keyOf(b));
      all.forEach((e, i) => this.setKey(e, i + 1));
      keys = entries.map((e) => this.keyOf(e)).sort((a, b) => a - b);
    }
    entries.forEach((e, i) => this.setKey(e, keys[i]));
  }

  /* ---------- helpers for the UI ---------- */

  /** The product with this name, registering it (or bringing it back if hidden) when needed. */
  ensureProduct(name: string, store?: string | null): Product {
    const found = [...this.products.values()].find((p) => normalizeName(p.name) === normalizeName(name));
    const addStore = store && !found?.stores.includes(store) ? [store] : [];
    if (!found) {
      const id = crypto.randomUUID();
      this.saveProduct({ id, household_id: this.householdId, name: name.trim().slice(0, 80), barcode: null, category: '', stores: addStore, note: '', archived: false });
      return this.products.get(id)!;
    }
    if (found.archived || addStore.length) this.saveProduct({ ...found, archived: false, stores: [...found.stores, ...addStore] });
    return this.products.get(found.id)!;
  }

  /**
   * Bought: records when (and where), and takes the product off the shopping list.
   * `item` is the list entry that was ticked, when it has no product of its own. Returns the undo.
   */
  buy(p: Product, where: string | null, item?: ShoppingItem): () => void {
    const items = this.shopping.filter((s) => s.product_id === p.id || s.id === item?.id);
    const event: StockEvent = {
      id: crypto.randomUUID(), household_id: this.householdId, product_id: p.id, delta: items[0]?.qty ?? 1, kind: 'purchase',
      price: null, store: where || null, user_id: this.session.userId, created_at: new Date().toISOString(),
    };
    this.dispatch({ type: 'event.add', event });
    for (const s of items) this.dispatch({ type: 'shopping.delete', id: s.id });
    return () => {
      this.dispatch({ type: 'event.delete', id: event.id });
      for (const s of items) this.dispatch({ type: 'shopping.add', item: s });
    };
  }

  /** Deletes a purchase record. Returns the undo. */
  deletePurchase(e: StockEvent): () => void {
    this.dispatch({ type: 'event.delete', id: e.id });
    // the server signs a restored record with whoever restores it
    return () => this.dispatch({ type: 'event.add', event: { ...e, user_id: this.session.userId } });
  }

  saveProduct(input: ProductInput) {
    // whitelist: callers may pass a whole Product, but rev/created_at belong to the server
    const fields: ProductFields = {
      id: input.id, household_id: input.household_id, name: input.name, barcode: input.barcode, category: input.category,
      stores: input.stores, note: input.note, archived: input.archived,
      // new products go to the end of the manual order
      sort_order: input.sort_order ?? this.products.get(input.id)?.sort_order ?? this.nextSortOrder(),
    };
    if (this.products.has(fields.id)) {
      const { id, household_id: _h, ...rest } = fields;
      this.dispatch({ type: 'product.update', id, fields: rest });
    } else {
      this.dispatch({ type: 'product.create', product: fields });
    }
    // stores typed on a product join the household's list
    const missing = fields.stores.filter((s) => !this.household.stores.includes(s));
    if (missing.length) this.dispatch({ type: 'household.update', id: this.householdId, fields: { stores: [...this.household.stores, ...missing] } });
  }
}
