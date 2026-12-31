// What the app needs from a server. Two implementations: Supabase (real, shared) and memory (demo / tests).
import type { Household, Member, Product, ProductFields, Session, ShoppingItem, StockEvent } from '../core/types';

/** A change made on this device. Queued in the outbox until the server accepts it; every op is idempotent. */
export type Op =
  | { type: 'product.create'; product: ProductFields }
  | { type: 'product.update'; id: string; fields: Partial<ProductFields> }
  | { type: 'event.add'; event: StockEvent }
  | { type: 'event.update'; id: string; fields: Pick<StockEvent, 'store' | 'created_at'> }
  | { type: 'event.delete'; id: string }
  | { type: 'shopping.add'; item: ShoppingItem }
  | { type: 'shopping.delete'; id: string }
  | { type: 'shopping.update'; id: string; fields: Partial<Pick<ShoppingItem, 'sort_order' | 'qty' | 'note' | 'name' | 'store'>> }
  | { type: 'household.update'; id: string; fields: Partial<Pick<Household, 'name' | 'stores' | 'store_colors'>> };

export interface Snapshot {
  household: Household;
  members: Member[];
  products: Product[];
  events: StockEvent[];
  shopping: ShoppingItem[];
}

export type Change =
  | { table: 'products'; type: 'upsert'; row: Product }
  | { table: 'stock_events'; type: 'upsert'; row: StockEvent }
  | { table: 'stock_events'; type: 'delete'; id: string }
  | { table: 'shopping_items'; type: 'upsert'; row: ShoppingItem }
  | { table: 'shopping_items'; type: 'delete'; id: string }
  | { table: 'households'; type: 'upsert'; row: Household }
  | { table: 'household_members'; type: 'changed' };

/** retry: true for network trouble (keep the op and try later); false when the server refused it. */
export class BackendError extends Error {
  constructor(message: string, readonly retry: boolean) { super(message); }
}

export interface Backend {
  readonly demo: boolean;
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): void;
  signUp(email: string, password: string): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;

  myHouseholds(): Promise<Household[]>;
  createHousehold(name: string, displayName: string): Promise<Household>;
  /** Returns the household id. */
  acceptInvite(token: string, displayName: string): Promise<string>;
  createInvite(householdId: string): Promise<string>;
  removeMember(householdId: string, userId: string): Promise<void>;
  updateDisplayName(householdId: string, name: string): Promise<void>;

  load(householdId: string, sinceIso: string): Promise<Snapshot>;
  /** Applies one op. For stock events it returns the product with its new rev. */
  apply(op: Op): Promise<{ product?: Product | null }>;
  subscribe(householdId: string, onChange: (c: Change) => void, onReconnect: () => void): () => void;
}

export const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 3) | 8).toString(16);
      });
