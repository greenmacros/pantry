// Consumption forecasting. Pure functions: everything is computed from the event log and a "now".
import type { Product, StockEvent } from './types';

export const DAY = 86_400_000;
/** Recent consumption counts more: an event this many days old weighs half as much as one today. */
export const HALF_LIFE_DAYS = 30;
export const WINDOW_DAYS = 90;
/** Rates measured over less time than this are spread over this many days, so one use the day after registering doesn't look like a daily habit. */
export const MIN_SPAN_DAYS = 7;

/** 'unknown': never counted nor bought (e.g. just imported), so it says nothing about what to buy. */
export type Status = 'out' | 'low' | 'ok' | 'unknown';

export interface Forecast {
  /** Units used per day, or null when there is not enough history to tell. */
  rate: number | null;
  daysLeft: number | null;
  runOut: Date | null;
  status: Status;
  needsBuying: boolean;
  suggestedQty: number;
}

export interface Settings {
  lead_days: number;
  cover_days: number;
}

const ms = (iso: string) => new Date(iso).getTime();

/**
 * Daily consumption rate, weighted towards recent weeks.
 * Each use/discard counts with weight 2^(-age/halfLife); the total is divided by the same weighting
 * integrated over the observed period, which gives an honest "units per day" even with irregular use.
 * Falls back to the spacing between purchases when nothing was recorded as used.
 */
export function consumptionRate(events: StockEvent[], now: number, startedAt?: string): number | null {
  if (!events.length) return null;
  const tau = HALF_LIFE_DAYS / Math.LN2;
  const first = Math.min(...events.map((e) => ms(e.created_at)), startedAt ? ms(startedAt) : Infinity);
  const spanDays = Math.max(MIN_SPAN_DAYS, Math.min(WINDOW_DAYS, (now - first) / DAY));
  const windowStart = now - spanDays * DAY;

  let weighted = 0;
  for (const e of events) {
    if ((e.kind !== 'consume' && e.kind !== 'discard') || ms(e.created_at) < windowStart) continue;
    const age = Math.max(0, (now - ms(e.created_at)) / DAY);
    weighted += -e.delta * Math.exp(-age / tau);
  }
  if (weighted > 0) return weighted / (tau * (1 - Math.exp(-spanDays / tau)));

  // nothing recorded as used: infer from how often it gets bought
  const buys = events.filter((e) => e.kind === 'purchase').sort((a, b) => ms(a.created_at) - ms(b.created_at));
  if (buys.length < 2) return null;
  const days = (ms(buys[buys.length - 1].created_at) - ms(buys[0].created_at)) / DAY;
  if (days < 1) return null;
  const bought = buys.slice(0, -1).reduce((s, e) => s + e.delta, 0); // the last purchase hasn't been used up yet
  return bought / days;
}

export function forecast(product: Product, qty: number, events: StockEvent[], settings: Settings, now: number): Forecast {
  const rate = consumptionRate(events, now, product.created_at);
  const daysLeft = rate && rate > 0 ? Math.max(0, qty) / rate : null;
  const runOut = daysLeft === null ? null : new Date(now + daysLeft * DAY);
  const low = qty <= product.min_qty || (daysLeft !== null && daysLeft <= settings.lead_days);
  const status: Status = product.rev === 0 && !events.length && qty === 0 ? 'unknown' : qty <= 0 ? 'out' : low ? 'low' : 'ok';
  return { rate, daysLeft, runOut, status, needsBuying: status === 'out' || status === 'low', suggestedQty: suggestQty(product, qty, rate, settings) };
}

/** How many to buy so that stock lasts `cover_days` and reaches the target, in whole units, at least 1. */
export function suggestQty(product: Product, qty: number, rate: number | null, settings: Settings): number {
  const wanted = Math.max(product.target_qty ?? 0, product.min_qty + 1, rate ? rate * (settings.cover_days + settings.lead_days) : 0);
  return Math.max(1, Math.ceil(wanted - Math.max(0, qty) - 1e-9));
}
