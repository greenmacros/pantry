export type EventKind = 'purchase' | 'consume' | 'adjust' | 'discard';

export interface Household {
  id: string;
  name: string;
  lead_days: number;
  cover_days: number;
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
  location: string;
  unit: string;
  /** Where it is usually bought, preferred first. */
  stores: string[];
  /** Quantity as last confirmed by the server (pending local changes are added on top). */
  qty: number;
  rev: number;
  min_qty: number;
  target_qty: number | null;
  note: string;
  archived: boolean;
  /** Manual order (drag and drop); shared number line with shopping items. */
  sort_order: number;
  created_at: string;
}

/** The fields a person edits; qty/rev are owned by the server. */
export type ProductFields = Omit<Product, 'qty' | 'rev' | 'created_at'>;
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
  store: string | null;
  sort_order: number;
  created_at: string;
}

export interface Session {
  userId: string;
  email: string;
}
