/** Only 'purchase' is recorded now; the others are rows left from when the app tracked stock. */
export type EventKind = 'purchase' | 'consume' | 'adjust' | 'discard';

export interface Household {
  id: string;
  name: string;
  stores: string[];
  /** store name → palette slot (0-7); stores without one get a slot by position */
  store_colors: Record<string, number>;
}

export interface Member {
  household_id: string;
  user_id: string;
  role: 'owner' | 'member';
  display_name: string;
}

export interface Product {
  id: string;
  household_id: string;
  name: string;
  barcode: string | null;
  category: string;
  /** Where it is usually bought, preferred first. */
  stores: string[];
  /** Bumped by the server on every event, so a stale copy can be told apart. */
  rev: number;
  note: string;
  archived: boolean;
  /** Manual order (drag and drop); shared number line with shopping items. */
  sort_order: number;
  created_at: string;
}

/** The fields a person edits; rev is owned by the server. */
export type ProductFields = Omit<Product, 'rev' | 'created_at'>;
/** What callers pass to save: the position is assigned for new products when absent. */
export type ProductInput = Omit<ProductFields, 'sort_order'> & { sort_order?: number };

export interface StockEvent {
  id: string;
  household_id: string;
  product_id: string;
  delta: number;
  kind: EventKind;
  price: number | null;
  store: string | null;
  user_id: string | null;
  created_at: string;
}

export interface ShoppingItem {
  id: string;
  household_id: string;
  product_id: string | null;
  name: string;
  qty: number | null;
  note: string;
  store: string | null;
  sort_order: number;
  created_at: string;
}

export interface Session {
  userId: string;
  email: string;
}
