// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { MemoryBackend } from '../src/data/memoryBackend';

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const btn = (txt: string, root: ParentNode = document) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent?.trim().replace(/^\p{Extended_Pictographic}\uFE0F?/u, '').startsWith(txt)) as HTMLButtonElement;
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { el.value = v; el.dispatchEvent(new Event('input')); };

describe('ui smoke (demo backend)', () => {
  it('signs in, imports a list by store, ticks things off, and keeps the purchase dates', async () => {
    window.scrollTo = () => {};
    document.body.innerHTML = '<div id="app"></div>';
    localStorage.clear();
    const { boot } = await import('../src/ui/main');
    await boot(new MemoryBackend(localStorage));
    btn('デモを始める').click();
    await wait(10);
    expect(q('header h1').textContent).toBe('我が家');
    // the app opens on the shopping list
    expect(q('nav [aria-current="page"]').textContent).toContain('買い物');
    expect(q('.empty-state').textContent).toContain('今は買うものはありません');
    btn('商品').click(); await wait();
    expect(q('.empty-state').textContent).toContain('まだ商品がありません');

    // import from settings
    btn('設定').click(); await wait();
    btn('データ').click(); await wait();
    btn('リストを取り込む').click();
    type(q<HTMLTextAreaElement>('.sheet textarea'), 'コストコ\nバナナ\n豆乳\n\n薬局\n- [ ] 豆乳\n- [x] ゴミ袋\n\nスーパ\n- [ ] バナナ');
    expect(q('.sheet .preview').textContent).toContain('新しい商品 3件');
    btn('取り込む', q('.sheet')).click();
    await wait();
    btn('‹ 設定').click(); await wait();
    btn('お店').click(); await wait();
    // stores keep the pasted order even though 豆乳 (コストコ+薬局) comes before スーパ items
    expect(document.querySelectorAll('.store-list .grip')).toHaveLength(3);
    expect([...document.querySelectorAll('.store-list .store-li-name')].map((e) => e.firstChild!.textContent)).toEqual(['コストコ', '薬局', 'スーパ']);

    // shopping: unchecked items were added, grouped under their first store
    btn('買い物').click(); await wait();
    expect(q('nav .badge').textContent).toBe('2');
    const groups = [...document.querySelectorAll('.store-group .store-name')].map((g) => g.textContent);
    expect(groups).toEqual(['コストコ']);
    // filter by store: 薬局 shows 豆乳 only
    btn('薬局').click(); await wait();
    expect([...document.querySelectorAll('.shop-row .nm, .card-row .nm')].map((e) => e.textContent)).toEqual(['豆乳']);
    // one tap: it leaves the list, no questions asked
    q('.shop-row .check-btn').click(); await wait();
    expect(document.querySelectorAll('.shop-row')).toHaveLength(0);
    expect(q('.overlay')).toBeNull();
    btn('元に戻す').click(); await wait();
    expect(document.querySelectorAll('.shop-row')).toHaveLength(1);
    q('.shop-row .check-btn').click(); await wait();
    expect(document.querySelectorAll('.shop-row')).toHaveLength(0);

    // add from the list (no typing): pick ゴミ袋 and バナナ is already listed
    btn('すべて').click(); await wait();
    btn('＋ 買うものを追加').click();
    const picker = q('.sheet');
    const rowOf = (name: string) => [...picker.querySelectorAll<HTMLButtonElement>('.pick-row')].find((r) => r.querySelector('.nm')!.textContent === name)!;
    expect(rowOf('バナナ').disabled).toBe(true);
    rowOf('ゴミ袋').click();
    btn('1件を追加', picker).click();
    await wait();
    expect([...document.querySelectorAll('.shop-row .nm')].map((e) => e.textContent)).toContain('ゴミ袋');

    // something new: typing its name registers it and puts it on the list
    btn('＋ 買うものを追加').click();
    type(q<HTMLInputElement>('.sheet input[type=search]'), 'パン');
    btn('「パン」を追加', q('.sheet')).click(); await wait();
    expect([...document.querySelectorAll('.shop-row .nm')].map((e) => e.textContent)).toContain('パン');

    // products: when it was last bought, and one tap to list it again
    btn('商品').click(); await wait();
    const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.card-row')].find((r) => r.querySelector('.nm')!.textContent === name)!;
    expect(row('豆乳').textContent).toContain('前回 今日');
    expect(row('パン').querySelector<HTMLButtonElement>('.to-list')!.disabled).toBe(true);
    row('豆乳').querySelector<HTMLButtonElement>('.to-list')!.click(); await wait();
    expect(row('豆乳').querySelector<HTMLButtonElement>('.to-list')!.disabled).toBe(true);

    // search keeps focus while typing
    const search = q<HTMLInputElement>('input[type=search]');
    search.focus();
    type(search, 'バナ');
    expect([...document.querySelectorAll('.card-row .nm')].map((e) => e.textContent)).toEqual(['バナナ']);
    type(search, '');

    // detail
    row('豆乳').querySelector<HTMLElement>('.item-main')!.click();
    expect(q('.sheet .history').textContent).toContain('薬局');
    expect(q('.sheet .barcode-row').textContent).toContain('未登録');
    btn('✕', q('.sheet')).click();

    // the log: one purchase, today, at 薬局; taking it back removes it
    btn('記録').click(); await wait();
    expect(q('.log-day').textContent).toBe('今日');
    expect([...document.querySelectorAll('.log-row .nm')].map((e) => e.textContent)).toEqual(['豆乳']);
    expect(q('.log-row').textContent).toContain('薬局');
    btn('取消').click(); await wait();
    expect(q('.empty-state').textContent).toContain('まだ記録がありません');
  });
});
