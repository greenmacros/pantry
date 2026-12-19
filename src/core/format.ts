import type { EventKind } from './types';
import type { Status } from './forecast';

const yenFmt = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });
export const yen = (n: number | null | undefined) => (n === null || n === undefined ? '—' : yenFmt.format(Math.round(n)));

/** Up to 2 decimals, no trailing zeros. */
export const qtyFmt = (n: number) => String(Math.round(n * 100) / 100);

export function daysLeftText(days: number | null): string {
  if (days === null) return '';
  if (days < 1) return '今日なくなりそう';
  if (days > 365) return '1年以上もつ';
  return `あと${Math.round(days)}日`;
}

export function dateShort(d: Date): string {
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function relTime(iso: string, now = Date.now()): string {
  const diff = (now - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'たった今';
  if (diff < 3600) return `${Math.floor(diff / 60)}分前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}時間前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}日前`;
  return dateShort(new Date(iso));
}

export function rateText(rate: number | null, unit: string): string {
  if (!rate) return '';
  if (rate >= 1) return `1日 ${qtyFmt(rate)}${unit}`;
  if (rate * 7 >= 1) return `週 ${qtyFmt(rate * 7)}${unit}`;
  return `月 ${qtyFmt(rate * 30)}${unit}`;
}

export const KIND_LABEL: Record<EventKind, string> = { purchase: '購入', consume: '使用', adjust: '数え直し', discard: '廃棄' };

export const STATUS: Record<Status, { icon: string; label: string }> = {
  out: { icon: '●', label: '在庫なし' },
  low: { icon: '▲', label: 'そろそろ' },
  ok: { icon: '✓', label: '十分' },
  unknown: { icon: '?', label: '未確認' },
};

export const UNITS = ['個', '本', '袋', '箱', 'パック', '枚', 'ロール', '缶', '瓶', 'kg', 'g', 'L', 'ml'];
export const LOCATIONS = ['冷蔵庫', '冷凍庫', 'パントリー', 'キッチン', '洗面所', '浴室', 'トイレ', '収納'];
export const CATEGORIES = ['食品', '飲み物', '調味料', '冷凍食品', '野菜・果物', '日用品', '洗剤', '衛生用品', '薬', '子供用品'];
