import type { EventKind } from './types';

const yenFmt = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });
export const yen = (n: number | null | undefined) => (n === null || n === undefined ? '—' : yenFmt.format(Math.round(n)));

/** Up to 2 decimals, no trailing zeros. */
export const qtyFmt = (n: number) => String(Math.round(n * 100) / 100);

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

/** 今日 / 昨日 / 12月19日(土), with the year when it is not this year. */
export function dayLabel(d: Date, now = new Date()): string {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return '今日';
  if (d.toDateString() === yesterday.toDateString()) return '昨日';
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}年`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日(${WEEKDAYS[d.getDay()]})`;
}

export const KIND_LABEL: Record<EventKind, string> = { purchase: '購入', consume: '使用', adjust: '数え直し', discard: '廃棄' };

export const CATEGORIES = ['食品', '飲み物', '調味料', '冷凍食品', '野菜・果物', '日用品', '洗剤', '衛生用品', '薬', '子供用品'];
