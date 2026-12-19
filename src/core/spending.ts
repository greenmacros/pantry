// Spending analysis over purchase events. Pure functions.
import type { Product, StockEvent } from './types';

export interface PriceStats {
  /** Average price per unit, weighted by units bought. */
  avgUnit: number;
  lastUnit: number;
  minUnit: number;
  minStore: string | null;
  /** Last unit price relative to the average: 0.1 means 10% more expensive than usual. */
  lastVsAvg: number;
  purchases: number;
}

const priced = (events: StockEvent[]) => events.filter((e) => e.kind === 'purchase' && e.price !== null && e.delta > 0);

export function monthKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Total spent per month for the last `months` months (oldest first), including months with nothing. */
export function monthlyTotals(events: StockEvent[], now: Date, months = 6): { month: string; total: number }[] {
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i--) keys.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1).toISOString()));
  const totals = new Map(keys.map((k) => [k, 0]));
  for (const e of priced(events)) {
    const k = monthKey(e.created_at);
    if (totals.has(k)) totals.set(k, totals.get(k)! + e.price!);
  }
  return keys.map((month) => ({ month, total: totals.get(month)! }));
}

/** Spend grouped by a product field (category, location…) or by store, since a date, largest first. */
export function totalsBy(events: StockEvent[], key: (e: StockEvent) => string, since: number): { key: string; total: number }[] {
  const m = new Map<string, number>();
  for (const e of priced(events)) {
    if (new Date(e.created_at).getTime() < since) continue;
    const k = key(e);
    m.set(k, (m.get(k) ?? 0) + e.price!);
  }
  return [...m].map(([k, total]) => ({ key: k, total })).sort((a, b) => b.total - a.total);
}

export function priceStats(events: StockEvent[]): PriceStats | null {
  const buys = priced(events).sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (!buys.length) return null;
  const units = buys.reduce((s, e) => s + e.delta, 0);
  const spent = buys.reduce((s, e) => s + e.price!, 0);
  const avgUnit = spent / units;
  const last = buys[buys.length - 1];
  const lastUnit = last.price! / last.delta;
  let min = buys[0];
  for (const e of buys) if (e.price! / e.delta < min.price! / min.delta) min = e;
  return {
    avgUnit, lastUnit, minUnit: min.price! / min.delta, minStore: min.store || null,
    lastVsAvg: avgUnit > 0 ? lastUnit / avgUnit - 1 : 0, purchases: buys.length,
  };
}

/** Expected spend for the next 30 days at the current consumption rate and usual price. */
export function monthlyCost(rate: number | null, stats: PriceStats | null): number | null {
  return rate && stats ? rate * 30 * stats.avgUnit : null;
}

export function eventsByProduct(events: StockEvent[]): Map<string, StockEvent[]> {
  const m = new Map<string, StockEvent[]>();
  for (const e of events) {
    const list = m.get(e.product_id);
    if (list) list.push(e); else m.set(e.product_id, [e]);
  }
  return m;
}

export function categoryOf(products: Map<string, Product>, fallback: string) {
  return (e: StockEvent) => products.get(e.product_id)?.category || fallback;
}
