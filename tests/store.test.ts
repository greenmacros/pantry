import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryBackend, type KV } from '../src/data/memoryBackend';
import type { Change } from '../src/data/backend';
import { Store } from '../src/data/store';
import type { ProductFields, ProductInput } from '../src/core/types';

class MemKV implements KV {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

let kv: MemKV;
let backend: MemoryBackend;
let store: Store;
let pid: string;

const fields = (over: Partial<ProductInput> = {}): ProductInput => ({
  id: crypto.randomUUID(), household_id: store.householdId, name: '牛乳', barcode: '490', category: '',
  stores: ['スーパ'], note: '', archived: false, ...over,
});

beforeEach(async () => {
  kv = new MemKV();
  backend = new MemoryBackend(kv);
  await backend.signIn();
  const session = (await backend.getSession())!;
  const hh = await backend.createHousehold('我が家', 'me');
  store = new Store(backend, session, kv, hh.id);
  await store.start();
  const f = fields();
  pid = f.id;
  store.saveProduct(f);
  await store.flush();
});

describe('Store', () => {
  it('creates products, adds their stores to the household, and finds by barcode', () => {
    expect(store.findByBarcode('490')?.name).toBe('牛乳');
    expect(store.household.stores).toEqual(['スーパ']);
  });

  it('buying takes the product off the list and records when and where', async () => {
    store.addShoppingItem({ product_id: pid, name: '牛乳' });
    store.addShoppingItem({ product_id: pid, name: '牛乳' }); // both people added it
    const before = Date.now();
    store.buy(store.products.get(pid)!, '薬局');
    await store.flush();
    await store.reload();
    expect(store.shopping).toHaveLength(0);
    expect(store.purchases()).toHaveLength(1);
    const e = store.lastPurchases().get(pid)!;
    expect([e.kind, e.delta, e.store]).toEqual(['purchase', 1, '薬局']);
    expect(Date.parse(e.created_at)).toBeGreaterThanOrEqual(before);
  });

  it('undo puts it back on the list and removes the record', async () => {
    const item = store.addShoppingItem({ product_id: pid, name: '牛乳' });
    const undo = store.buy(store.products.get(pid)!, null);
    await store.flush();
    undo();
    await store.flush();
    await store.reload();
    expect(store.shopping.map((s) => s.id)).toEqual([item.id]);
    expect(store.purchases()).toHaveLength(0);
  });

  it('undo while the purchase is still being sent also reaches the server', async () => {
    const item = store.addShoppingItem({ product_id: pid, name: '牛乳' });
    await store.flush();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const apply = backend.apply.bind(backend);
    backend.apply = async (op) => { const res = await apply(op); if (op.type === 'event.add') await gate; return res; };
    const undo = store.buy(store.products.get(pid)!, null);
    await tick();
    undo();
    release();
    await store.flush();
    await store.reload();
    expect(store.purchases()).toHaveLength(0);
    expect(store.shopping.map((s) => s.id)).toEqual([item.id]);
  });

  it('offline: buying shows at once, survives an app restart, and syncs later', async () => {
    store.addShoppingItem({ product_id: pid, name: '牛乳' });
    await store.flush();
    backend.offline = true;
    store.buy(store.products.get(pid)!, 'スーパ');
    await tick();
    expect(store.shopping).toHaveLength(0);
    expect(store.online).toBe(false);

    // the app is closed and reopened while still offline
    store.stop();
    const again = new Store(backend, store.session, kv, store.householdId);
    await again.start();
    expect(again.shopping).toHaveLength(0);
    expect(again.purchases()).toHaveLength(1);
    expect(again.pendingCount()).toBe(2);

    backend.offline = false;
    await again.flush();
    // and the server really has it
    const fresh = new Store(backend, store.session, new MemKV(), store.householdId);
    await fresh.start();
    expect(fresh.shopping).toHaveLength(0);
    expect(fresh.purchases()).toHaveLength(1);
    again.stop(); fresh.stop();
  });

  it('undo of a purchase the server never saw leaves no trace', async () => {
    backend.offline = true;
    const undo = store.buy(store.products.get(pid)!, null);
    await tick();
    undo();
    expect(store.pendingCount()).toBe(0);
    expect(store.purchases()).toHaveLength(0);
  });

  it('a snapshot taken before a tick does not bring the item back', async () => {
    store.addShoppingItem({ product_id: pid, name: '牛乳' });
    await store.flush();
    const load = backend.load.bind(backend);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    backend.load = async (id, since) => { const snap = await load(id, since); await gate; return snap; };
    const reloading = store.reload();
    await tick();
    store.buy(store.products.get(pid)!, null);
    await store.flush();
    release();
    await reloading;
    expect(store.shopping).toHaveLength(0);
    expect(store.purchases()).toHaveLength(1);
  });

  it("a partner's edit arrives live, but does not override an unsent change here", async () => {
    let send!: (c: Change) => void;
    backend.subscribe = ((_: string, cb: (c: Change) => void) => { send = cb; return () => {}; }) as typeof backend.subscribe;
    const other = new Store(backend, store.session, new MemKV(), store.householdId);
    await other.start();
    const item = other.addShoppingItem({ name: 'パン' });
    await other.flush();
    send({ table: 'shopping_items', type: 'upsert', row: { ...item, sort_order: 99, note: '6枚切り' } });
    expect([other.shopping[0].sort_order, other.shopping[0].note]).toEqual([99, '6枚切り']);
    backend.offline = true;
    other.dispatch({ type: 'shopping.delete', id: item.id });
    send({ table: 'shopping_items', type: 'upsert', row: { ...item, sort_order: 5 } });
    expect(other.shopping).toHaveLength(0);
    other.stop();
  });

  it('a purchase record can be corrected, deleted and restored', async () => {
    store.buy(store.products.get(pid)!, 'スーパ');
    const at = '2026-12-01T03:00:00.000Z';
    store.dispatch({ type: 'event.update', id: store.purchases()[0].id, fields: { store: '薬局', created_at: at } });
    await store.flush(); await store.reload();
    const e = store.purchases()[0];
    expect([e.store, e.created_at]).toEqual(['薬局', at]);
    const undo = store.deletePurchase(e);
    await store.flush(); await store.reload();
    expect(store.purchases()).toHaveLength(0);
    undo();
    await store.flush(); await store.reload();
    expect(store.purchases().map((x) => [x.store, x.created_at])).toEqual([['薬局', at]]);
  });

  it('ensureProduct reuses a product by name, brings back hidden ones, and registers new ones', () => {
    store.saveProduct({ ...store.products.get(pid)!, archived: true });
    const p = store.ensureProduct(' 牛乳 ', '薬局');
    expect([p.id, p.archived, p.stores]).toEqual([pid, false, ['スーパ', '薬局']]);
    const fresh = store.ensureProduct('パン');
    expect([fresh.name, fresh.stores]).toEqual(['パン', []]);
    expect(store.products.size).toBe(2);
  });

  it('a refused change is dropped and reported, not retried forever', async () => {
    store.saveProduct(fields({ name: '豆乳', barcode: '490' })); // duplicate barcode
    await store.flush();
    await tick();
    expect(store.pendingCount()).toBe(0);
    expect(store.lastError).toMatch(/duplicate/);
    expect([...store.products.values()].filter((p) => p.name === '豆乳')).toHaveLength(0);
  });

  it('saveProduct never sends server-owned fields', async () => {
    const p = store.products.get(pid)!;
    store.saveProduct({ ...p, name: '低脂肪乳' } as ProductFields);
    const op = store.outbox.at(-1)!;
    expect(op.type).toBe('product.update');
    if (op.type === 'product.update') expect(Object.keys(op.fields)).not.toContain('rev');
  });

  it('reorder: a subset swaps only its own positions; ties are spread out first', async () => {
    const a = fields({ name: 'A', barcode: null }), b = fields({ name: 'B', barcode: null }), c = fields({ name: 'C', barcode: null });
    for (const f of [a, b, c]) store.saveProduct(f);
    const order = () => store.activeProducts().sort((x, y) => x.sort_order - y.sort_order).map((p) => p.name);
    expect(order()).toEqual(['牛乳', 'A', 'B', 'C']); // new products go to the end
    // move C before A, as if only A and C were visible (B filtered out)
    store.reorder([{ kind: 'product', id: c.id }, { kind: 'product', id: a.id }]);
    expect(order()).toEqual(['牛乳', 'C', 'B', 'A']);
    // free shopping items share the number line
    const item = store.addShoppingItem({ name: 'パン' });
    store.reorder([{ kind: 'item', id: item.id }, { kind: 'product', id: pid }]);
    expect(store.shopping.find((s) => s.id === item.id)!.sort_order).toBeLessThan(store.products.get(pid)!.sort_order);
    // ties (all zero) get spread without losing the order
    for (const p of store.products.values()) store.dispatch({ type: 'product.update', id: p.id, fields: { sort_order: 0 } });
    store.reorder([{ kind: 'product', id: b.id }, { kind: 'product', id: a.id }]);
    const keys = [...store.products.values()].map((p) => p.sort_order);
    expect(new Set(keys).size).toBe(keys.length);
    expect(store.products.get(b.id)!.sort_order).toBeLessThan(store.products.get(a.id)!.sort_order);
    await store.flush();
    await store.reload();
    expect(store.products.get(b.id)!.sort_order).toBeLessThan(store.products.get(a.id)!.sort_order);
  });

  it('a store keeps its colour when the list is reordered', () => {
    store.dispatch({ type: 'household.update', id: store.householdId, fields: { stores: ['スーパ', '薬局', 'コストコ'] } });
    const before = { ...store.household.store_colors };
    store.dispatch({ type: 'household.update', id: store.householdId, fields: { stores: ['コストコ', 'スーパ', '薬局'] } });
    expect(store.household.store_colors).toEqual(before);
    expect(new Set(Object.values(before)).size).toBe(3);
  });
});
