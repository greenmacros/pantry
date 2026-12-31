import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import type { Household, Member, Product, Session, ShoppingItem, StockEvent } from '../core/types';
import { BackendError, type Backend, type Change, type Op, type Snapshot } from './backend';

/** Postgres returns numeric columns as strings; normalise the rows the app uses. */
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const toProduct = (r: Record<string, unknown>): Product => ({
  ...(r as unknown as Product), rev: Number(r.rev),
  stores: (r.stores as string[] | null) ?? [], sort_order: Number(r.sort_order ?? 0),
});
const toEvent = (r: Record<string, unknown>): StockEvent => ({ ...(r as unknown as StockEvent), delta: Number(r.delta), price: num(r.price) });
const toItem = (r: Record<string, unknown>): ShoppingItem => ({ ...(r as unknown as ShoppingItem), qty: num(r.qty), note: (r.note as string | null) ?? '', sort_order: Number(r.sort_order ?? 0) });
const toHousehold = (r: Record<string, unknown>): Household => ({
  ...(r as unknown as Household), stores: (r.stores as string[] | null) ?? [], store_colors: (r.store_colors as Record<string, number> | null) ?? {},
});

/** The auth server answers in English; translate the ones people will actually see. */
function authMessage(m: string): string {
  if (/invalid login credentials/i.test(m)) return 'メールアドレスかパスワードが違います';
  if (/already registered|already exists/i.test(m)) return 'このメールアドレスは登録済みです。ログインしてください';
  if (/signups not allowed|signup.*disabled/i.test(m)) return '新規登録は締め切られています';
  if (/password/i.test(m) && /least|short|weak/i.test(m)) return 'パスワードは8文字以上にしてください';
  return m;
}

/** Network failures come back without a Postgres error code: those are worth retrying, refusals are not. */
function fail(error: PostgrestError | { message: string; code?: string } | null): never {
  const code = error && 'code' in error ? error.code : '';
  const retry = !code || /fetch|network|timeout/i.test(error?.message ?? '');
  throw new BackendError(error?.message ?? 'unknown error', retry);
}

async function call<T>(p: PromiseLike<{ data: T; error: PostgrestError | null }>): Promise<T> {
  let res: { data: T; error: PostgrestError | null };
  try { res = await p; } catch (e) { throw new BackendError(String(e), true); }
  if (res.error) fail(res.error);
  return res.data;
}

export class SupabaseBackend implements Backend {
  readonly demo = false;
  private sb: SupabaseClient;

  constructor(url: string, anonKey: string) {
    this.sb = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  }

  async getSession(): Promise<Session | null> {
    const { data } = await this.sb.auth.getSession();
    const u = data.session?.user;
    return u ? { userId: u.id, email: u.email ?? '' } : null;
  }

  onAuthChange(cb: (s: Session | null) => void) {
    this.sb.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED') return;
      const u = session?.user;
      cb(u ? { userId: u.id, email: u.email ?? '' } : null);
    });
  }

  async signUp(email: string, password: string) {
    const { data, error } = await this.sb.auth.signUp({ email, password });
    if (error) throw new BackendError(authMessage(error.message), !error.status);
    if (!data.session) throw new BackendError('登録はできましたが、ログインできませんでした（メール確認がオンになっている可能性があります）', false);
  }

  async signIn(email: string, password: string) {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw new BackendError(authMessage(error.message), !error.status);
  }

  async signOut() { await this.sb.auth.signOut(); }

  async myHouseholds() {
    const rows = await call(this.sb.from('households').select('*').order('created_at'));
    return (rows as Record<string, unknown>[]).map(toHousehold);
  }

  async createHousehold(name: string, displayName: string) {
    return toHousehold(await call(this.sb.rpc('create_household', { p_name: name, p_display_name: displayName })) as Record<string, unknown>);
  }

  async acceptInvite(token: string, displayName: string) {
    return (await call(this.sb.rpc('accept_invite', { p_token: token, p_display_name: displayName }))) as string;
  }

  async createInvite(householdId: string) {
    return (await call(this.sb.rpc('create_invite', { p_household: householdId }))) as string;
  }

  async removeMember(householdId: string, userId: string) {
    await call(this.sb.from('household_members').delete().eq('household_id', householdId).eq('user_id', userId));
  }

  async updateDisplayName(householdId: string, name: string) {
    const s = await this.getSession();
    await call(this.sb.from('household_members').update({ display_name: name }).eq('household_id', householdId).eq('user_id', s?.userId ?? ''));
  }

  async load(householdId: string, sinceIso: string): Promise<Snapshot> {
    const [household, members, products, shopping] = await Promise.all([
      call(this.sb.from('households').select('*').eq('id', householdId).single()),
      call(this.sb.from('household_members').select('household_id,user_id,role,display_name').eq('household_id', householdId)),
      call(this.sb.from('products').select('*').eq('household_id', householdId)),
      call(this.sb.from('shopping_items').select('*').eq('household_id', householdId).order('created_at')),
    ]);
    // the API returns at most 1000 rows per request
    const events: StockEvent[] = [];
    for (let from = 0; ; from += 1000) {
      const page = (await call(this.sb.from('stock_events').select('*').eq('household_id', householdId)
        .gte('created_at', sinceIso).order('created_at').order('id').range(from, from + 999))) as Record<string, unknown>[];
      events.push(...page.map(toEvent));
      if (page.length < 1000) break;
    }
    return {
      household: toHousehold(household as Record<string, unknown>),
      members: members as Member[],
      products: (products as Record<string, unknown>[]).map(toProduct),
      events,
      shopping: (shopping as Record<string, unknown>[]).map(toItem),
    };
  }

  /** Row level security doesn't fail an update it forbids, it just changes nothing: report that instead of losing it quietly. */
  private async changed(p: PromiseLike<{ data: { id: string }[] | null; error: PostgrestError | null }>) {
    if (!(await call(p))?.length) throw new BackendError('変更する権限がないか、すでに削除されています', false);
  }

  async apply(op: Op): Promise<{ product?: Product | null }> {
    const sb = this.sb;
    switch (op.type) {
      case 'product.create': {
        // rev/created_at are server-owned; ignoreDuplicates makes a retried create a no-op
        await call(sb.from('products').upsert(op.product, { onConflict: 'id', ignoreDuplicates: true }));
        const row = await call(sb.from('products').select('*').eq('id', op.product.id).maybeSingle());
        return { product: row ? toProduct(row as Record<string, unknown>) : null };
      }
      case 'product.update': {
        const { id: _id, household_id: _h, ...fields } = op.fields;
        await call(sb.from('products').update(fields).eq('id', op.id));
        return {};
      }
      case 'event.add': {
        const e = op.event;
        const row = await call(sb.rpc('add_stock_event', {
          p_id: e.id, p_household: e.household_id, p_product: e.product_id, p_delta: e.delta, p_kind: e.kind,
          p_price: e.price, p_store: e.store, p_at: e.created_at,
        }));
        return { product: row ? toProduct(row as Record<string, unknown>) : null };
      }
      case 'event.update':
        await this.changed(sb.from('stock_events').update(op.fields).eq('id', op.id).select('id'));
        return {};
      case 'event.delete': {
        const row = await call(sb.rpc('delete_stock_event', { p_id: op.id }));
        return { product: row && (row as Record<string, unknown>).id ? toProduct(row as Record<string, unknown>) : null };
      }
      case 'shopping.add': {
        const { created_at: _c, ...item } = op.item;
        await call(sb.from('shopping_items').upsert(item, { onConflict: 'id', ignoreDuplicates: true }));
        return {};
      }
      case 'shopping.update':
        await call(sb.from('shopping_items').update(op.fields).eq('id', op.id));
        return {};
      case 'shopping.delete':
        await call(sb.from('shopping_items').delete().eq('id', op.id));
        return {};
      case 'household.update':
        await this.changed(sb.from('households').update(op.fields).eq('id', op.id).select('id'));
        return {};
    }
  }

  subscribe(householdId: string, onChange: (c: Change) => void, onReconnect: () => void): () => void {
    const filter = `household_id=eq.${householdId}`;
    let wasJoined = false;
    const ch = this.sb.channel(`household:${householdId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products', filter }, (p) => {
        if (p.eventType !== 'DELETE') onChange({ table: 'products', type: 'upsert', row: toProduct(p.new) });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'stock_events', filter }, (p) => {
        onChange({ table: 'stock_events', type: 'upsert', row: toEvent(p.new) });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'stock_events', filter }, (p) => {
        onChange({ table: 'stock_events', type: 'upsert', row: toEvent(p.new) });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_items', filter }, (p) => {
        if (p.eventType !== 'DELETE') onChange({ table: 'shopping_items', type: 'upsert', row: toItem(p.new) });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'households', filter: `id=eq.${householdId}` }, (p) => {
        onChange({ table: 'households', type: 'upsert', row: toHousehold(p.new) });
      })
      // deletes cannot be filtered by column; they carry only the id, and ids we don't know are ignored
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'stock_events' }, (p) => {
        const id = (p.old as { id?: string }).id;
        if (id) onChange({ table: 'stock_events', type: 'delete', id });
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'shopping_items' }, (p) => {
        const id = (p.old as { id?: string }).id;
        if (id) onChange({ table: 'shopping_items', type: 'delete', id });
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          // changes made while the channel was down were missed: let the store reload
          if (wasJoined) onReconnect();
          wasJoined = true;
        }
      });
    return () => { void this.sb.removeChannel(ch); };
  }
}
