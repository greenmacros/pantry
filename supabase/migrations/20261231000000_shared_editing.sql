-- The app is now a shared shopping list with a purchase log, so both people can edit all of it.

-- Stores live on the household. Until now only the owner could change them, and a member's change was
-- silently ignored. Which columns can change is still limited by the column grants (stores, colours, name…).
drop policy households_update on public.households;
create policy households_update on public.households for update to authenticated
  using (public.is_member(id)) with check (public.is_member(id));

-- Purchase records: correct the store or the date, or delete one, whoever recorded it and whenever.
grant update (store, created_at) on public.stock_events to authenticated;
create policy events_update on public.stock_events for update to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id) and created_at <= now() + interval '5 minutes');

drop policy events_delete on public.stock_events;
create policy events_delete on public.stock_events for delete to authenticated
  using (public.is_member(household_id));

-- "牛乳 ×2, 低脂肪のほう"
alter table public.shopping_items add column note text not null default '' check (char_length(note) <= 100);
