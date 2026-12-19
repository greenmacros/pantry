// Parses a shopping list pasted from a notes or checklist app:
//
//   業務スーパー            ← a line that is not an item starts a store section
//   - [ ] ココナッツオイル    ← unchecked: still needed
//   - [x] オートミール        ← checked
//   ペーパータオル           ← plain lines after a store line are items too (see below)
//
// Without checkboxes it is ambiguous whether a plain line is a store or an item. Rule: a plain line
// that follows a blank line (or starts the text) is a store; plain lines right after a store or an
// item are items, and so are plain lines after a blank line when the store above has no items yet
// ("コストコ\n\nカットキャベツ"). Known store names are always stores.

export interface ImportedItem {
  name: string;
  stores: string[];
  /** true when any occurrence was an unchecked "- [ ]" item */
  needed: boolean;
}

export interface ImportResult {
  stores: string[];
  items: ImportedItem[];
}

const CHECKBOX = /^\s*[-*・]?\s*\[( |x|X|✓)?\]\s*(.*)$/;
const BULLET = /^\s*[-*・•]\s+(.*)$/;

/** Folds width/case differences so "ﾊﾞﾅﾅ" / "バナナ" and "Amazon" / "amazon" merge. */
export const normalizeName = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

export function parseShoppingList(text: string, knownStores: string[] = []): ImportResult {
  const known = new Set(knownStores.map(normalizeName));
  const stores: string[] = [];
  const byName = new Map<string, ImportedItem>();
  let store: string | null = null;
  let afterBlank = true;

  let storeHasItems = false;
  const addStore = (name: string) => {
    storeHasItems = false;
    const existing = stores.find((s) => normalizeName(s) === normalizeName(name));
    store = existing ?? name;
    if (!existing) stores.push(name);
  };
  const addItem = (raw: string, needed: boolean) => {
    const name = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (!name) return;
    const key = normalizeName(name);
    const item = byName.get(key) ?? { name, stores: [], needed: false };
    if (store && !item.stores.includes(store)) item.stores.push(store);
    item.needed ||= needed;
    byName.set(key, item);
    storeHasItems = true;
  };

  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) { afterBlank = true; continue; }
    const box = CHECKBOX.exec(line);
    const bullet = BULLET.exec(line);
    if (box) addItem(box[2], !box[1] || box[1] === ' ');
    else if (bullet) addItem(bullet[1], false);
    // a store heading followed by a blank line still owns the lines after it until it has an item
    else if (known.has(normalizeName(line)) || store === null || (afterBlank && storeHasItems)) addStore(line.trim());
    else addItem(line, false);
    afterBlank = false;
  }
  return { stores, items: [...byName.values()] };
}
