-- From the Supabase advisors:
-- 1. Trigger functions are never meant to be called through the API (Postgres refuses anyway); revoke it outright.
-- 2. Wrap auth.uid() in a sub-select so policies evaluate it once per query, not once per row.

revoke execute on function public.stock_event_apply(), public.stock_event_check() from public, anon, authenticated;

drop policy members_update_self on public.household_members;
create policy members_update_self on public.household_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy members_delete on public.household_members;
create policy members_delete on public.household_members for delete to authenticated
  using ((public.is_owner(household_id) and user_id <> (select auth.uid())) or (user_id = (select auth.uid()) and role <> 'owner'));

drop policy events_insert on public.stock_events;
create policy events_insert on public.stock_events for insert to authenticated
  with check (public.is_member(household_id) and user_id = (select auth.uid()));

drop policy events_delete on public.stock_events;
create policy events_delete on public.stock_events for delete to authenticated
  using (public.is_member(household_id) and user_id = (select auth.uid()) and created_at > now() - interval '1 day');
