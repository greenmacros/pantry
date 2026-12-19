import { describe, expect, it } from 'vitest';
import { DAY, consumptionRate, forecast, suggestQty } from '../src/core/forecast';
import { monthlyCost, monthlyTotals, priceStats, totalsBy } from '../src/core/spending';
import type { EventKind, Product, StockEvent } from '../src/core/types';

const NOW = new Date('2026-12-19T12:00:00Z').getTime();
let n = 0;
const ev = (daysAgo: number, delta: number, kind: EventKind, price: number | null = null, store: string | null = null): StockEvent => ({
  id: String(n++), household_id: 'h', product_id: 'p', delta, kind, price, store, user_id: 'u',
  created_at: new Date(NOW - daysAgo * DAY).toISOString(),
});
const product = (over: Partial<Product> = {}): Product => ({
  id: 'p', household_id: 'h', name: '牛乳', barcode: null, category: '飲み物', location: '冷蔵庫', unit: '本', stores: [],
  qty: 0, rev: 0, min_qty: 1, target_qty: null, note: '', archived: false, sort_order: 0,
  created_at: new Date(NOW - 120 * DAY).toISOString(), ...over,
});
const S = { lead_days: 5, cover_days: 14 };

describe('consumptionRate', () => {
  it('returns null without history', () => {
    expect(consumptionRate([], NOW)).toBeNull();
    expect(consumptionRate([ev(3, 2, 'purchase')], NOW)).toBeNull();
  });

  it('a steady habit gives its true daily rate', () => {
    // one unit every day for 90 days
    const events = Array.from({ length: 90 }, (_, i) => ev(i + 0.5, -1, 'consume'));
    expect(consumptionRate(events, NOW, events[89].created_at)).toBeCloseTo(1, 1);
    // one unit every 3 days
    const sparse = Array.from({ length: 30 }, (_, i) => ev(i * 3 + 1, -1, 'consume'));
    expect(consumptionRate(sparse, NOW, new Date(NOW - 90 * DAY).toISOString())).toBeCloseTo(1 / 3, 1);
  });

  it('weights recent weeks more than old ones', () => {
    const start = new Date(NOW - 90 * DAY).toISOString();
    const recentHeavy = [...Array.from({ length: 20 }, (_, i) => ev(i, -1, 'consume'))];
    const oldHeavy = [...Array.from({ length: 20 }, (_, i) => ev(70 + i, -1, 'consume'))];
    expect(consumptionRate(recentHeavy, NOW, start)!).toBeGreaterThan(consumptionRate(oldHeavy, NOW, start)! * 3);
  });

  it('does not overreact to a brand-new product', () => {
    const r = consumptionRate([ev(0.5, -1, 'consume')], NOW, new Date(NOW - DAY).toISOString());
    expect(r!).toBeLessThan(0.2); // spread over at least 7 days, not "1 per day"
  });

  it('counts discards, ignores adjustments and purchases', () => {
    const start = new Date(NOW - 30 * DAY).toISOString();
    const a = consumptionRate([ev(5, -2, 'discard'), ev(6, 10, 'adjust'), ev(7, 3, 'purchase')], NOW, start)!;
    const b = consumptionRate([ev(5, -2, 'consume')], NOW, start)!;
    expect(a).toBeCloseTo(b, 6);
  });

  it('falls back to purchase spacing when nothing was recorded as used', () => {
    // 2 bought every 10 days
    const buys = [ev(30, 2, 'purchase'), ev(20, 2, 'purchase'), ev(10, 2, 'purchase'), ev(0, 2, 'purchase')];
    expect(consumptionRate(buys, NOW)).toBeCloseTo(0.2, 6);
  });
});

describe('forecast & suggestion', () => {
  const daily = Array.from({ length: 120 }, (_, i) => ev(i + 0.5, -1, 'consume')); // 1/day since the product was registered

  it('ok with plenty, low when it will run out within the lead time, out at zero', () => {
    expect(forecast(product(), 20, daily, S, NOW).status).toBe('ok');
    const low = forecast(product(), 4, daily, S, NOW);
    expect(low.status).toBe('low');
    expect(low.daysLeft!).toBeGreaterThan(3);
    expect(low.runOut!.getTime()).toBeGreaterThan(NOW);
    expect(forecast(product(), 0, daily, S, NOW).status).toBe('out');
    expect(forecast(product(), -1, daily, S, NOW).daysLeft).toBe(0);
  });

  it('without history only the minimum quantity matters', () => {
    expect(forecast(product({ min_qty: 2 }), 2, [], S, NOW)).toMatchObject({ status: 'low', rate: null, daysLeft: null });
    expect(forecast(product({ min_qty: 2 }), 3, [], S, NOW).status).toBe('ok');
  });

  it('a product never counted or bought is unknown and not on the shopping list', () => {
    expect(forecast(product(), 0, [], S, NOW)).toMatchObject({ status: 'unknown', needsBuying: false });
    // once something happened, zero means out
    expect(forecast(product(), 0, [ev(2, 1, 'purchase'), ev(1, -1, 'consume')], S, NOW)).toMatchObject({ status: 'out', needsBuying: true });
  });

  it('suggests enough to cover the period, in whole units', () => {
    // ~1/day * (14 + 5) days = ~19, have 4 → buy ~15
    const f = forecast(product(), 4, daily, S, NOW);
    expect(f.suggestedQty).toBeGreaterThanOrEqual(14);
    expect(f.suggestedQty).toBeLessThanOrEqual(17);
    expect(Number.isInteger(f.suggestedQty)).toBe(true);
  });

  it('suggestion respects target and minimum, and is at least 1', () => {
    expect(suggestQty(product({ target_qty: 6 }), 2, null, S)).toBe(4);
    expect(suggestQty(product({ min_qty: 3 }), 0, null, S)).toBe(4);
    expect(suggestQty(product({ target_qty: 2 }), 10, null, S)).toBe(1);
    expect(suggestQty(product(), 0, 0.1, S)).toBe(2); // 0.1*19 = 1.9 → 2
    expect(suggestQty(product(), 0, 0.1 * 20 / 19, S)).toBe(2); // exactly 2.0 must not become 3
  });
});

describe('spending', () => {
  const now = new Date('2026-12-19T12:00:00');
  const buys = [
    { ...ev(0, 2, 'purchase', 400, 'A'), created_at: '2026-12-05T10:00:00' },
    { ...ev(0, 4, 'purchase', 600, 'B'), created_at: '2026-11-20T10:00:00' },
    { ...ev(0, 1, 'purchase', 250, 'A'), created_at: '2026-06-01T10:00:00' }, // outside 6 months
    { ...ev(0, 1, 'purchase', null), created_at: '2026-12-06T10:00:00' }, // no price: ignored
    { ...ev(0, -1, 'consume'), created_at: '2026-12-07T10:00:00' },
  ];

  it('monthly totals include empty months, oldest first', () => {
    const m = monthlyTotals(buys, now, 6);
    expect(m.map((x) => x.month)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(m.at(-1)!.total).toBe(400);
    expect(m.at(-2)!.total).toBe(600);
    expect(m[0].total).toBe(0);
  });

  it('totals by store since a date', () => {
    expect(totalsBy(buys, (e) => e.store ?? '?', new Date('2026-11-01').getTime())).toEqual([
      { key: 'B', total: 600 }, { key: 'A', total: 400 },
    ]);
  });

  it('price stats: weighted average, last vs average, cheapest store', () => {
    const s = priceStats(buys)!;
    expect(s.purchases).toBe(3);
    expect(s.avgUnit).toBeCloseTo(1250 / 7, 6);
    expect(s.lastUnit).toBe(200); // 400 / 2, the latest
    expect(s.minUnit).toBe(150);
    expect(s.minStore).toBe('B');
    expect(s.lastVsAvg).toBeCloseTo(200 / (1250 / 7) - 1, 6);
    expect(priceStats([ev(1, -1, 'consume')])).toBeNull();
  });

  it('monthly cost from rate and usual price', () => {
    expect(monthlyCost(0.5, priceStats(buys))).toBeCloseTo(15 * 1250 / 7, 6);
    expect(monthlyCost(null, priceStats(buys))).toBeNull();
  });
});
