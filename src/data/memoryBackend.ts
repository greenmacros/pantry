// A single-device backend kept in localStorage. Used for demo mode (no Supabase configured) and in tests.
// It mirrors the server's rules that matter to the app: idempotent ops, rev bumped by events.
import type { Household, Member, Product, Session, ShoppingItem, StockEvent } from '../core/types';
import { BackendError, newId, type Backend, type Op, type Snapshot } from './backend';

interface Db {
  households: Household[];
  members: Member[];
  products: Product[];
  events: StockEvent[];
  shopping: ShoppingItem[];
}

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

const DB_KEY = 'pantry:demo-db';
const SESSION_KEY = 'pantry:demo-session';
const DEMO_USER = '00000000-0000-4000-8000-000000000000';

export class MemoryBackend implements Backend {
  readonly demo = true;
  private db: Db;
  private authCb: ((s: Session | null) => void) | null = null;
  /** Set to simulate being offline (tests). */
  offline = false;

  constructor(private storage: KV | null) {
    let db: Db | null = null;
    try { db = JSON.parse(storage?.getItem(DB_KEY) ?? 'null'); } catch { /* fresh */ }
    this.db = db ?? { households: [], members: [], products: [], events: [], shopping: [] };
  }

  private save() { try { this.storage?.setItem(DB_KEY, JSON.stringify(this.db)); } catch { /* full */ } }
  private net() { if (this.offline) throw new BackendError('offline', true); }

  async getSession(): Promise<Session | null> {
    return this.storage?.getItem(SESSION_KEY) ? { userId: DEMO_USER, email: 'demo@example.com' } : null;
  }
  onAuthChange(cb: (s: Session | null) => void) { this.authCb = cb; }
  async signUp() { await this.signIn(); }
  async signIn() {
    this.storage?.setItem(SESSION_KEY, '1');
    this.authCb?.(await this.getSession());
  }
  async signOut() { this.storage?.removeItem(SESSION_KEY); this.authCb?.(null); }

  async myHouseholds() {
    return this.db.households.filter((h) => this.db.members.some((m) => m.household_id === h.id && m.user_id === DEMO_USER));
  }
  async createHousehold(name: string, displayName: string) {
    const h: Household = { id: newId(), name, stores: [], store_colors: {} };
    this.db.households.push(h);
    this.db.members.push({ household_id: h.id, user_id: DEMO_USER, role: 'owner', display_name: displayName });
    this.save();
    return h;
  }
  async acceptInvite(): Promise<string> { throw new BackendError('デモモードでは招待は使えません', false); }
  async createInvite(): Promise<string> { throw new BackendError('デモモードでは招待は使えません', false); }
  async removeMember() { /* single user */ }
  async updateDisplayName(householdId: string, name: string) {
    const m = this.db.members.find((x) => x.household_id === householdId && x.user_id === DEMO_USER);
    if (m) m.display_name = name;
    this.save();
  }

  async load(householdId: string, sinceIso: string): Promise<Snapshot> {
    this.net();
    const household = this.db.households.find((h) => h.id === householdId);
    if (!household) throw new BackendError('household not found', false);
    const mine = <T extends { household_id: string }>(rows: T[]) => structuredClone(rows.filter((r) => r.household_id === householdId));
    return {
      household: structuredClone(household),
      members: mine(this.db.members),
      products: mine(this.db.products),
      events: mine(this.db.events).filter((e) => e.created_at >= sinceIso),
      shopping: mine(this.db.shopping),
    };
  }

  async apply(op: Op): Promise<{ product?: Product | null }> {
    this.net();
    const db = this.db;
    const product = (id: string) => db.products.find((p) => p.id === id);
    let result: { product?: Product | null } = {};
    switch (op.type) {
      case 'product.create': {
        const existing = product(op.product.id);
        if (op.product.barcode && db.products.some((p) => p.id !== op.product.id && p.household_id === op.product.household_id && p.barcode === op.product.barcode)) {
          throw new BackendError('duplicate barcode', false);
        }
        if (!existing) db.products.push({ ...op.product, rev: 0, created_at: new Date().toISOString() });
        result = { product: structuredClone(product(op.product.id)!) };
        break;
      }
      case 'product.update': {
        const p = product(op.id);
        if (p) Object.assign(p, op.fields);
        break;
      }
      case 'event.add': {
        const p = product(op.event.product_id);
        if (!p) throw new BackendError('product not found', false);
        if (!db.events.some((e) => e.id === op.event.id)) {
          db.events.push({ ...op.event, user_id: DEMO_USER });
          p.rev += 1;
        }
        result = { product: structuredClone(p) };
        break;
      }
      case 'event.update': {
        const e = db.events.find((x) => x.id === op.id);
        if (e) Object.assign(e, op.fields);
        break;
      }
      case 'event.delete': {
        const i = db.events.findIndex((e) => e.id === op.id);
        if (i < 0) return { product: null };
        const [e] = db.events.splice(i, 1);
        const p = product(e.product_id);
        if (p) { p.rev += 1; }
        result = { product: p ? structuredClone(p) : null };
        break;
      }
      case 'shopping.add':
        if (!db.shopping.some((s) => s.id === op.item.id)) db.shopping.push(op.item);
        break;
      case 'shopping.update': {
        const it = db.shopping.find((x) => x.id === op.id);
        if (it) Object.assign(it, op.fields);
        break;
      }
      case 'shopping.delete':
        db.shopping = db.shopping.filter((s) => s.id !== op.id);
        break;
      case 'household.update': {
        const h = db.households.find((x) => x.id === op.id);
        if (h) Object.assign(h, op.fields);
        break;
      }
    }
    this.save();
    return result;
  }

  subscribe() { return () => {}; }
}
