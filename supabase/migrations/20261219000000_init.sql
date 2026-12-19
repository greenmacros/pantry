-- Pantry: shared household inventory.
-- Every row belongs to a household; row level security lets only that household's members see or change it.
-- stock_events is the source of truth for quantities; products.qty is a cache kept in step by triggers.

-- ---------- tables ----------

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  lead_days int not null default 5 check (lead_days between 0 and 60),     -- warn this many days before running out
  cover_days int not null default 14 check (cover_days between 1 and 120), -- a purchase should last this long
  stores text[] not null default '{}' check (cardinality(stores) <= 30),   -- where the household shops, in display order
  store_colors jsonb not null default '{}',                                -- store name -> palette slot
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  display_name text not null default '' check (char_length(display_name) <= 40),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index household_members_user on public.household_members (user_id);

create table public.household_invites (
  -- two v4 uuids: ~244 random bits, not guessable
  token text primary key default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  household_id uuid not null references public.households on delete cascade,
  created_by uuid not null default auth.uid() references auth.users on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days',
  used_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  barcode text check (barcode is null or char_length(barcode) between 1 and 64),
  category text not null default '' check (char_length(category) <= 30),
  location text not null default '' check (char_length(location) <= 30),
  unit text not null default '個' check (char_length(unit) between 1 and 10),
  stores text[] not null default '{}' check (cardinality(stores) <= 10), -- where it is usually bought, preferred first
  qty numeric not null default 0,       -- maintained by triggers on stock_events
  rev bigint not null default 0,        -- bumped on every qty change so clients can ignore stale copies
  min_qty numeric not null default 1 check (min_qty >= 0),
  target_qty numeric check (target_qty is null or target_qty > 0),
  note text not null default '' check (char_length(note) <= 200),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (household_id, barcode)
);

create table public.stock_events (
  id uuid primary key default gen_random_uuid(), -- generated on the device so retries are idempotent
  household_id uuid not null references public.households on delete cascade,
  product_id uuid not null references public.products on delete cascade,
  delta numeric not null check (delta <> 0),
  kind text not null check (kind in ('purchase', 'consume', 'adjust', 'discard')),
  price numeric check (price is null or price >= 0), -- total paid for this purchase
  store text check (store is null or char_length(store) <= 40),
  user_id uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  check (kind <> 'purchase' or delta > 0),
  check (kind not in ('consume', 'discard') or delta < 0),
  check (price is null or kind = 'purchase')
);
create index stock_events_household_time on public.stock_events (household_id, created_at);
create index stock_events_product on public.stock_events (product_id);

create table public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  product_id uuid references public.products on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  qty numeric check (qty is null or qty > 0),
  store text check (store is null or char_length(store) <= 40), -- for items with no product
  created_at timestamptz not null default now()
);

-- ---------- membership helpers ----------
-- security definer so policies can consult household_members without recursing into its own policy.

create function public.is_member(h uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members m where m.household_id = h and m.user_id = auth.uid());
$$;

create function public.is_owner(h uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members m where m.household_id = h and m.user_id = auth.uid() and m.role = 'owner');
$$;

-- ---------- quantity triggers ----------

create function public.stock_event_check() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.products p where p.id = new.product_id and p.household_id = new.household_id) then
    raise exception 'product does not belong to this household' using errcode = '42501';
  end if;
  return new;
end $$;

create function public.stock_event_apply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.products set qty = qty + new.delta, rev = rev + 1 where id = new.product_id;
    return new;
  else
    update public.products set qty = qty - old.delta, rev = rev + 1 where id = old.product_id;
    return old;
  end if;
end $$;

create trigger stock_events_check before insert on public.stock_events
  for each row execute function public.stock_event_check();
create trigger stock_events_apply after insert or delete on public.stock_events
  for each row execute function public.stock_event_apply();

-- ---------- RPCs ----------

create function public.create_household(p_name text, p_display_name text) returns public.households
language plpgsql security definer set search_path = '' as $$
declare h public.households;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  insert into public.households (name) values (p_name) returning * into h;
  insert into public.household_members (household_id, user_id, role, display_name)
    values (h.id, auth.uid(), 'owner', coalesce(p_display_name, ''));
  return h;
end $$;

create function public.create_invite(p_household uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if not public.is_owner(p_household) then raise exception 'only the owner can invite' using errcode = '42501'; end if;
  insert into public.household_invites (household_id, created_by) values (p_household, auth.uid()) returning token into t;
  return t;
end $$;

-- Single use, 7 days. Returns the household id.
create function public.accept_invite(p_token text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare inv public.household_invites;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into inv from public.household_invites where token = p_token for update;
  if inv is null or inv.expires_at < now() or (inv.used_by is not null and inv.used_by <> auth.uid()) then
    raise exception 'invite is invalid or expired' using errcode = 'P0001';
  end if;
  insert into public.household_members (household_id, user_id, role, display_name)
    values (inv.household_id, auth.uid(), 'member', coalesce(p_display_name, ''))
    on conflict (household_id, user_id) do nothing;
  update public.household_invites set used_by = auth.uid() where token = p_token;
  return inv.household_id;
end $$;

-- Idempotent: a retried call with the same id does not apply the change twice. Returns the product with its new qty.
create function public.add_stock_event(
  p_id uuid, p_household uuid, p_product uuid, p_delta numeric, p_kind text,
  p_price numeric default null, p_store text default null, p_at timestamptz default null
) returns public.products
language plpgsql security invoker set search_path = '' as $$
declare p public.products;
begin
  insert into public.stock_events (id, household_id, product_id, delta, kind, price, store, created_at)
    values (p_id, p_household, p_product, p_delta, p_kind, p_price, nullif(p_store, ''), least(coalesce(p_at, now()), now()))
    on conflict (id) do nothing;
  select * into p from public.products where id = p_product;
  return p;
end $$;

-- Undo. Returns the product with its new qty (or null if the product is gone).
create function public.delete_stock_event(p_id uuid) returns public.products
language plpgsql security invoker set search_path = '' as $$
declare pid uuid; p public.products;
begin
  delete from public.stock_events where id = p_id returning product_id into pid;
  if pid is null then return null; end if;
  select * into p from public.products where id = pid;
  return p;
end $$;

-- ---------- row level security ----------

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;
alter table public.products enable row level security;
alter table public.stock_events enable row level security;
alter table public.shopping_items enable row level security;

create policy households_read on public.households for select to authenticated using (public.is_member(id));
create policy households_update on public.households for update to authenticated using (public.is_owner(id)) with check (public.is_owner(id));

create policy members_read on public.household_members for select to authenticated using (public.is_member(household_id));
create policy members_update_self on public.household_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
-- the owner can remove others; anyone can leave
create policy members_delete on public.household_members for delete to authenticated
  using ((public.is_owner(household_id) and user_id <> auth.uid()) or (user_id = auth.uid() and role <> 'owner'));

create policy invites_read on public.household_invites for select to authenticated using (public.is_owner(household_id));
create policy invites_delete on public.household_invites for delete to authenticated using (public.is_owner(household_id));

create policy products_read on public.products for select to authenticated using (public.is_member(household_id));
create policy products_insert on public.products for insert to authenticated with check (public.is_member(household_id));
create policy products_update on public.products for update to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));

create policy events_read on public.stock_events for select to authenticated using (public.is_member(household_id));
create policy events_insert on public.stock_events for insert to authenticated
  with check (public.is_member(household_id) and user_id = auth.uid());
-- undo: only your own events from the last day
create policy events_delete on public.stock_events for delete to authenticated
  using (public.is_member(household_id) and user_id = auth.uid() and created_at > now() - interval '1 day');

create policy shopping_all on public.shopping_items for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));

-- ---------- privileges ----------
-- Supabase grants everything to anon/authenticated by default; narrow that down.

revoke all on public.households, public.household_members, public.household_invites,
  public.products, public.stock_events, public.shopping_items from anon, authenticated;

grant select on public.households to authenticated;
grant update (name, lead_days, cover_days, stores, store_colors) on public.households to authenticated;
grant select, delete on public.household_members to authenticated;
grant update (display_name) on public.household_members to authenticated;
grant select, delete on public.household_invites to authenticated;
grant select on public.products to authenticated;
-- qty and rev are absent on purpose: only the triggers change them
grant insert (id, household_id, name, barcode, category, location, unit, stores, min_qty, target_qty, note, archived)
  on public.products to authenticated;
grant update (name, barcode, category, location, unit, stores, min_qty, target_qty, note, archived)
  on public.products to authenticated;
grant select, delete on public.stock_events to authenticated;
grant insert (id, household_id, product_id, delta, kind, price, store, created_at) on public.stock_events to authenticated;
grant select, insert, update, delete on public.shopping_items to authenticated;

revoke execute on function public.create_household, public.create_invite, public.accept_invite,
  public.add_stock_event, public.delete_stock_event, public.is_member, public.is_owner from public, anon;
grant execute on function public.create_household, public.create_invite, public.accept_invite,
  public.add_stock_event, public.delete_stock_event, public.is_member, public.is_owner to authenticated;

-- ---------- realtime ----------

alter publication supabase_realtime add table public.households, public.products, public.stock_events, public.shopping_items;
