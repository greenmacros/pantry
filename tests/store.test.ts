import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryBackend, type KV } from '../src/data/memoryBackend';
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
  id: crypto.randomUUID(), household_id: store.householdId, name: '牛乳', barcode: '490', category: '', location: '', unit: '本',
  stores: ['スーパ'], min_qty: 1, target_qty: null, note: '', archived: false, ...over,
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
    expect(store.forecast(pid).status).toBe('unknown');
  });

  it('quantities follow events and survive a reload from the server', async () => {
    store.addEvent(pid, 3, 'purchase', { price: 300, store: 'スーパ' });
    store.addEvent(pid, -1, 'consume');
    await store.flush();
    expect(store.qty(pid)).toBe(2);
    expect(store.pendingCount()).toBe(0);
    await store.reload();
    expect(store.qty(pid)).toBe(2);
    expect(store.forecast(pid).status).toBe('ok');
  });

  it('offline: changes show at once, queue up, survive an app restart, and sync later', async () => {
    backend.offline = true;
    store.addEvent(pid, 5, 'purchase');
    store.addEvent(pid, -2, 'consume');
    await tick();
    expect(store.qty(pid)).toBe(3);
    expect(store.pendingCount()).toBe(2);
    expect(store.online).toBe(false);

    // the app is closed and reopened while still offline
    store.stop();
    const again = new Store(backend, store.session, kv, store.householdId);
    await again.start();
    expect(again.qty(pid)).toBe(3);
    expect(again.pendingCount()).toBe(2);

    backend.offline = false;
    await again.flush();
    expect(again.pendingCount()).toBe(0);
    expect(again.qty(pid)).toBe(3);
    // and the server really has it
    const fresh = new Store(backend, store.session, new MemKV(), store.householdId);
    await fresh.start();
    expect(fresh.qty(pid)).toBe(3);
    again.stop(); fresh.stop();
  });

  it('undo of an event the server never saw just drops it', async () => {
    backend.offline = true;
    const e = store.addEvent(pid, -1, 'consume')!;
    store.dispatch({ type: 'event.delete', id: e.id });
    expect(store.pendingCount()).toBe(0);
    expect(store.qty(pid)).toBe(0);
    expect(store.eventsOf(pid)).toHaveLength(0);
  });

  it('undo of a synced event reverses the quantity', async () => {
    const e = store.addEvent(pid, 4, 'purchase')!;
    await store.flush();
    store.dispatch({ type: 'event.delete', id: e.id });
    await store.flush();
    expect(store.qty(pid)).toBe(0);
  });

  it('a refused change is dropped and reported, not retried forever', async () => {
    store.saveProduct(fields({ name: '豆乳', barcode: '490' })); // duplicate barcode
    await store.flush();
    await tick();
    expect(store.pendingCount()).toBe(0);
    expect(store.lastError).toMatch(/duplicate/);
    expect([...store.products.values()].filter((p) => p.name === '豆乳')).toHaveLength(0);
  });

  it('setCount records the difference as an adjustment', async () => {
    store.setCount(pid, 6);
    store.setCount(pid, 6); // no-op
    await store.flush();
    expect(store.qty(pid)).toBe(6);
    expect(store.eventsOf(pid).map((e) => [e.kind, e.delta])).toEqual([['adjust', 6]]);
  });

  it('saveProduct never sends server-owned fields', async () => {
    const p = store.products.get(pid)!;
    store.saveProduct({ ...p, name: '低脂肪乳' } as ProductFields);
    const op = store.outbox.at(-1)!;
    expect(op.type).toBe('product.update');
    if (op.type === 'product.update') expect(Object.keys(op.fields)).not.toContain('qty');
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
