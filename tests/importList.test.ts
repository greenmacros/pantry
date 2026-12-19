import { describe, expect, it } from 'vitest';
import { parseShoppingList } from '../src/core/importList';

const SAMPLE = `Amazon
ペーパータオル
シャンプー

業務スーパー
- [ ] ココナッツオイル
- [x] オートミール
- [x] 砂糖

KALDI
- [ ] クリスピーブレッド


薬局
- [x] 豆乳
- [ ] 

🍑
- [x] おやすみまん

スーパ
- [x] 砂糖
- [x] バナナ

コストコ
豆乳
バナナ
ﾊﾞﾅﾅ
`;

describe('parseShoppingList', () => {
  const r = parseShoppingList(SAMPLE);

  it('finds stores in order, with or without checkboxes, including emoji names', () => {
    expect(r.stores).toEqual(['Amazon', '業務スーパー', 'KALDI', '薬局', '🍑', 'スーパ', 'コストコ']);
  });

  it('plain lines under a store are items', () => {
    expect(r.items.find((i) => i.name === 'ペーパータオル')?.stores).toEqual(['Amazon']);
  });

  it('the same product in several stores becomes one item with all its stores', () => {
    expect(r.items.find((i) => i.name === '砂糖')?.stores).toEqual(['業務スーパー', 'スーパ']);
    expect(r.items.find((i) => i.name === '豆乳')?.stores).toEqual(['薬局', 'コストコ']);
    // half-width katakana merges with full-width
    expect(r.items.filter((i) => i.name === 'バナナ')).toHaveLength(1);
    expect(r.items.find((i) => i.name === 'バナナ')?.stores).toEqual(['スーパ', 'コストコ']);
  });

  it('unchecked items are marked as needed; empty checkboxes are skipped', () => {
    expect(r.items.find((i) => i.name === 'ココナッツオイル')?.needed).toBe(true);
    expect(r.items.find((i) => i.name === 'オートミール')?.needed).toBe(false);
    expect(r.items.some((i) => i.name === '')).toBe(false);
  });

  it('a blank line right after a store heading does not turn the first item into a store', () => {
    const x = parseShoppingList('コストコ\n\nカットキャベツ\nさつまいも\n\n薬局\n- [x] 喉薬');
    expect(x.stores).toEqual(['コストコ', '薬局']);
    expect(x.items.map((i) => [i.name, i.stores[0]])).toEqual([['カットキャベツ', 'コストコ'], ['さつまいも', 'コストコ'], ['喉薬', '薬局']]);
  });

  it('known stores are recognised even without a blank line before them', () => {
    const x = parseShoppingList('コストコ\n柔軟剤\n薬局\n喉薬', ['薬局']);
    expect(x.stores).toEqual(['コストコ', '薬局']);
    expect(x.items.map((i) => [i.name, i.stores[0]])).toEqual([['柔軟剤', 'コストコ'], ['喉薬', '薬局']]);
  });
});
