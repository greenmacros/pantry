// 分析: spending over time and by store, what runs out soon, and what to buy where.
import { dateShort, daysLeftText, rateText, yen } from '../core/format';
import { categoryOf, monthlyCost, monthlyTotals, priceStats, totalsBy } from '../core/spending';
import type { Store } from '../data/store';
import { h, s, fill } from './dom';
import { openProduct } from './product';

const DAY = 86_400_000;

export function renderAnalysis(store: Store, root: HTMLElement) {
  const now = new Date();
  const months = monthlyTotals(store.events, now, 6);
  const thisMonth = months.at(-1)!.total;
  const lastMonth = months.at(-2)!.total;
  const products = store.activeProducts();
  const rows = products.map((p) => {
    const f = store.forecast(p.id);
    const stats = priceStats(store.eventsOf(p.id));
    return { p, f, stats, cost: monthlyCost(f.rate, stats) };
  });
  const expected = rows.reduce((sum, r) => sum + (r.cost ?? 0), 0);
  const since90 = now.getTime() - 90 * DAY;
  const byStore = totalsBy(store.events, (e) => e.store || 'お店未記入', since90);
  const byCat = totalsBy(store.events, categoryOf(store.products, 'カテゴリなし'), since90);
  const soon = rows.filter((r) => r.f.runOut && r.f.daysLeft! <= 14 && r.f.status !== 'unknown').sort((a, b) => a.f.daysLeft! - b.f.daysLeft!);
  const pricey = rows.filter((r) => r.stats && r.stats.purchases >= 3 && r.stats.lastVsAvg > 0.15);
  const toBuy = rows.filter((r) => r.f.needsBuying);
  const hasPurchases = store.events.some((e) => e.kind === 'purchase' && e.price !== null);

  fill(root, 
    h('div', { class: 'tiles' },
      tile('今月の支出', yen(thisMonth), lastMonth ? `先月 ${yen(lastMonth)}` : ''),
      tile('これから30日の見込み', expected ? yen(expected) : '—', '使うペース × いつもの単価')),

    h('section', { class: 'section' }, h('h3', {}, '月ごとの支出'),
      hasPurchases ? monthChart(months) : h('p', { class: 'muted' }, '「購入した」で金額を入れると、ここに表示されます。')),

    toBuy.length ? h('section', { class: 'section' }, h('h3', {}, '買い時のもの'),
      h('ul', { class: 'plain' }, toBuy.map((r) => {
        const best = r.stats?.minStore;
        const est = r.stats ? r.stats.avgUnit * r.f.suggestedQty : null;
        return h('li', {}, h('button', { class: 'link-row', onClick: () => openProduct(store, r.p.id) },
          h('b', {}, r.p.name),
          h('span', { class: 'muted' }, [`${r.f.suggestedQty}${r.p.unit}`, est !== null ? `約${yen(est)}` : '', best ? `${best}が安い` : r.p.stores[0] ?? ''].filter(Boolean).join(' · '))));
      }))) : null,

    soon.length ? h('section', { class: 'section' }, h('h3', {}, '2週間以内になくなりそう'),
      h('ul', { class: 'plain' }, soon.map((r) => h('li', {}, h('button', { class: 'link-row', onClick: () => openProduct(store, r.p.id) },
        h('b', {}, r.p.name), h('span', { class: 'muted' }, `${daysLeftText(r.f.daysLeft)}（${dateShort(r.f.runOut!)}）· ${rateText(r.f.rate, r.p.unit)}`)))))) : null,

    pricey.length ? h('section', { class: 'section' }, h('h3', {}, '前回はいつもより高かった'),
      h('ul', { class: 'plain' }, pricey.map((r) => h('li', {}, h('button', { class: 'link-row', onClick: () => openProduct(store, r.p.id) },
        h('b', {}, r.p.name),
        h('span', { class: 'muted' }, `+${Math.round(r.stats!.lastVsAvg * 100)}% · 平均 ${yen(r.stats!.avgUnit)}/${r.p.unit}${r.stats!.minStore ? ` · 最安 ${r.stats!.minStore}` : ''}`)))))) : null,

    byStore.length ? h('section', { class: 'section' }, h('h3', {}, 'お店別（90日）'), barList(byStore)) : null,
    byCat.length ? h('section', { class: 'section' }, h('h3', {}, 'カテゴリ別（90日）'), barList(byCat)) : null,

    rows.some((r) => r.f.rate) ? h('section', { class: 'section' }, h('h3', {}, 'よく使うもの'),
      h('ul', { class: 'plain' }, rows.filter((r) => r.f.rate).sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || b.f.rate! - a.f.rate!).slice(0, 10).map((r) =>
        h('li', {}, h('button', { class: 'link-row', onClick: () => openProduct(store, r.p.id) },
          h('b', {}, r.p.name), h('span', { class: 'muted' }, [rateText(r.f.rate, r.p.unit), r.cost !== null ? `月 約${yen(r.cost)}` : ''].filter(Boolean).join(' · '))))))) : null,

    !hasPurchases && !rows.some((r) => r.f.rate) ? h('p', { class: 'muted center' }, '使った・買った記録がたまると、予測や比較が出てきます。') : null,
  );
}

const tile = (label: string, value: string, sub: string) =>
  h('div', { class: 'tile' }, h('div', { class: 'muted' }, label), h('div', { class: 'tile-value' }, value), sub ? h('div', { class: 'muted small' }, sub) : null);

/** Single-series column chart: one hue, value on hover/tap, plus a table for screen readers. */
function monthChart(months: { month: string; total: number }[]) {
  const W = 320, H = 150, top = 18, bottom = 22, gap = 10;
  const max = Math.max(...months.map((m) => m.total), 1);
  const bw = (W - gap * (months.length - 1)) / months.length;
  const tip = h('div', { class: 'chart-tip', 'aria-live': 'polite' }, '');
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': '月ごとの支出' });
  svg.append(s('line', { x1: 0, x2: W, y1: H - bottom, y2: H - bottom, class: 'axis' }));
  months.forEach((m, i) => {
    const x = i * (bw + gap);
    const bh = (m.total / max) * (H - top - bottom);
    const label = `${Number(m.month.slice(5))}月`;
    const y = H - bottom - bh;
    // bar with a rounded top only: a rounded rect with its bottom corners covered
    const g = s('g', { class: 'bar-g', tabindex: 0 });
    if (bh > 0) {
      const r = Math.min(4, bh / 2, bw / 2);
      g.append(s('path', { class: 'bar-mark', d: `M${x},${H - bottom} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${H - bottom} Z` }));
    }
    // generous hit area: the whole column
    g.append(s('rect', { x, y: 0, width: bw, height: H, fill: 'transparent' }));
    g.append(s('text', { x: x + bw / 2, y: H - 6, 'text-anchor': 'middle', class: 'tick' }, label));
    if (i === months.length - 1 && m.total > 0) g.append(s('text', { x: x + bw / 2, y: y - 5, 'text-anchor': 'middle', class: 'val' }, yen(m.total)));
    const show = () => { tip.textContent = `${label}: ${yen(m.total)}`; svg.querySelectorAll('.bar-g').forEach((b) => b.classList.toggle('dim', b !== g)); };
    const hide = () => { tip.textContent = ''; svg.querySelectorAll('.bar-g').forEach((b) => b.classList.remove('dim')); };
    g.addEventListener('pointerenter', show); g.addEventListener('focus', show);
    g.addEventListener('pointerleave', hide); g.addEventListener('blur', hide);
    g.addEventListener('click', show);
    svg.append(g);
  });
  return h('div', {}, tip, svg,
    h('details', { class: 'table-view' }, h('summary', {}, '表で見る'),
      h('table', {}, h('tbody', {}, months.map((m) => h('tr', {}, h('th', {}, `${m.month.slice(0, 4)}年${Number(m.month.slice(5))}月`), h('td', {}, yen(m.total))))))));
}

/** Labelled horizontal bars: name and amount are text, the bar only shows proportion. */
function barList(items: { key: string; total: number }[]) {
  const max = Math.max(...items.map((i) => i.total), 1);
  const total = items.reduce((s2, i) => s2 + i.total, 0);
  return h('ul', { class: 'hbars' }, items.slice(0, 8).map((i) => h('li', { title: `${i.key}: ${yen(i.total)}（${Math.round((i.total / total) * 100)}%）` },
    h('div', { class: 'hbar-label' }, h('span', {}, i.key), h('span', {}, `${yen(i.total)} `, h('span', { class: 'muted' }, `${Math.round((i.total / total) * 100)}%`))),
    h('div', { class: 'hbar-track' }, h('div', { class: 'hbar-fill', style: `width:${Math.max(2, (i.total / max) * 100)}%` })))));
}

