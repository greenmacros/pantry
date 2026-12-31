// Runs the real migration on an in-process Postgres (PGlite) with stand-ins for what Supabase provides,
// then acts as different users to prove households cannot see or touch each other's data.
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const SUPABASE_STUBS = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  create publication supabase_realtime;
  -- mimic Supabase's default privileges so the migration's revokes are actually exercised
  alter default privileges in schema public grant all on tables to anon, authenticated;
`;

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

let db: PGlite;

/** Runs sql as a signed-in user (or as anon with null), inside a transaction so the role resets. */
async function as<T = Record<string, unknown>>(user: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(user ? `set local role authenticated; select set_config('request.jwt.claim.sub', '${user}', true);` : 'set local role anon;');
    const res = await tx.query<T>(sql, params);
    return res.rows;
  });
}

const fails = async (p: Promise<unknown>) => { await expect(p).rejects.toThrow(); };

let houseA: string;
let houseB: string;
let productA: string;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SUPABASE_STUBS);
  // every migration, in order, exactly as `supabase db push` applies them
  for (const f of readdirSync('supabase/migrations').filter((x) => x.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'));
  }
  await db.exec(`insert into auth.users values ('${A}'), ('${B}'), ('${C}')`);
  houseA = (await as<{ id: string }>(A, `select (create_household('A家', 'あ')).id`))[0].id;
  houseB = (await as<{ id: string }>(B, `select (create_household('B家', 'び')).id`))[0].id;
  productA = (await as<{ id: string }>(A, `insert into products (household_id, name, barcode) values ($1, '牛乳', '4901234567890') returning id`, [houseA]))[0].id;
}, 60_000);

describe('RLS: households are isolated', () => {
  it('a member sees only their own household and products', async () => {
    expect((await as(A, 'select name from households')).map((r) => r.name)).toEqual(['A家']);
    expect(await as(B, 'select * from products')).toHaveLength(0);
    expect(await as(B, 'select * from stock_events')).toHaveLength(0);
    expect(await as(B, 'select * from household_members where household_id = $1', [houseA])).toHaveLength(0);
  });

  it('trigger functions cannot be called through the API', async () => {
    await fails(as(A, 'select public.stock_event_apply()'));
    await fails(as(null, 'select public.stock_event_apply()'));
  });

  it('anon sees and does nothing', async () => {
    await fails(as(null, 'select * from products'));
    await fails(as(null, `select create_household('x', 'y')`));
  });

  it('an outsider cannot write into another household', async () => {
    await fails(as(B, `insert into products (household_id, name) values ($1, '侵入')`, [houseA]));
    await fails(as(B, `select add_stock_event(gen_random_uuid(), $1, $2, -1, 'consume')`, [houseA, productA]));
    // pointing an event at a foreign product from your own household is refused too
    await fails(as(B, `select add_stock_event(gen_random_uuid(), $1, $2, -1, 'consume')`, [houseB, productA]));
    const upd = await as(B, `update products set name = 'x' where id = $1 returning id`, [productA]);
    expect(upd).toHaveLength(0);
    await fails(as(B, `select create_invite($1)`, [houseA]));
    await fails(as(B, `update households set name = 'x' where id = $1`, [houseA]).then((r) => { if (!r.length) throw new Error('no-op'); }));
  });

  it('qty can only change through stock events', async () => {
    await fails(as(A, `update products set qty = 99 where id = $1`, [productA]));
    const id = crypto.randomUUID();
    const [p1] = await as<{ qty: string; rev: string }>(A, `select * from add_stock_event($1, $2, $3, 3, 'purchase', 450, 'スーパー')`, [id, houseA, productA]);
    expect(Number(p1.qty)).toBe(3);
    // retry with the same id is a no-op
    const [p2] = await as<{ qty: string }>(A, `select * from add_stock_event($1, $2, $3, 3, 'purchase', 450, 'スーパー')`, [id, houseA, productA]);
    expect(Number(p2.qty)).toBe(3);
    const [p3] = await as<{ qty: string }>(A, `select * from add_stock_event($1, $2, $3, -1, 'consume')`, [crypto.randomUUID(), houseA, productA]);
    expect(Number(p3.qty)).toBe(2);
    // undo the purchase
    const [p4] = await as<{ qty: string; rev: string }>(A, `select * from delete_stock_event($1)`, [id]);
    expect(Number(p4.qty)).toBe(-1);
    expect(Number(p4.rev)).toBeGreaterThan(Number(p1.rev));
    // invalid combinations are rejected by checks
    await fails(as(A, `select add_stock_event(gen_random_uuid(), $1, $2, -1, 'purchase')`, [houseA, productA]));
    await fails(as(A, `select add_stock_event(gen_random_uuid(), $1, $2, 1, 'consume')`, [houseA, productA]));
  });

  it('invites: owner only, single use, then the guest is a full member', async () => {
    const [{ t }] = await as<{ t: string }>(A, `select create_invite($1) as t`, [houseA]);
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    const [{ h }] = await as<{ h: string }>(C, `select accept_invite($1, 'しー') as h`, [t]);
    expect(h).toBe(houseA);
    expect(await as(C, 'select * from products')).toHaveLength(1);
    // members can record events, but cannot invite
    await as(C, `select add_stock_event(gen_random_uuid(), $1, $2, -1, 'consume')`, [houseA, productA]);
    await fails(as(C, `select create_invite($1)`, [houseA]));
    // the same token cannot be reused by someone else
    await fails(as(B, `select accept_invite($1, 'び')`, [t]));
    await fails(as(B, `select accept_invite('nope', 'び')`));
  });

  it('either member can correct or delete a purchase; outsiders and other columns cannot', async () => {
    const id = crypto.randomUUID();
    await as(A, `select add_stock_event($1, $2, $3, 1, 'purchase', null, 'スーパー', now() - interval '9 days')`, [id, houseA, productA]);
    const sql = `update stock_events set store = '薬局', created_at = now() - interval '3 days' where id = $1 returning store`;
    expect(await as(B, sql, [id])).toHaveLength(0);
    expect(await as(C, sql, [id])).toEqual([{ store: '薬局' }]);
    await fails(as(C, `update stock_events set created_at = now() + interval '2 days' where id = $1`, [id]));
    await fails(as(C, `update stock_events set delta = 5 where id = $1`, [id]));
    expect(await as(B, `delete from stock_events where id = $1 returning id`, [id])).toHaveLength(0);
    expect(await as(C, `delete from stock_events where id = $1 returning id`, [id])).toHaveLength(1);
  });

  it('a member can change the stores, an outsider cannot', async () => {
    const sql = `update households set stores = '{薬局}' where id = $1 returning stores`;
    expect(await as(C, sql, [houseA])).toEqual([{ stores: ['薬局'] }]);
    expect(await as(B, sql, [houseA])).toHaveLength(0);
  });

  it('the owner can remove a member, who then loses access', async () => {
    await as(A, `delete from household_members where household_id = $1 and user_id = $2`, [houseA, C]);
    expect(await as(C, 'select * from products')).toHaveLength(0);
    // the owner cannot remove themselves (the household would be orphaned)
    const r = await as(A, `delete from household_members where user_id = $1 returning user_id`, [A]);
    expect(r).toHaveLength(0);
  });

  it('shopping items are isolated too', async () => {
    await as(A, `insert into shopping_items (household_id, name) values ($1, 'パン')`, [houseA]);
    expect(await as(B, 'select * from shopping_items')).toHaveLength(0);
    await fails(as(B, `insert into shopping_items (household_id, name) values ($1, 'x')`, [houseA]));
  });
});
