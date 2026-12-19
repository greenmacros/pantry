-- Manual order for drag and drop. Products and shopping items share one number line, so a shopping list
-- that mixes both sorts consistently. Doubles leave room to insert between neighbours.
alter table public.products add column sort_order double precision not null default 0;
alter table public.shopping_items add column sort_order double precision not null default 0;

-- existing rows: keep the order they were created in
update public.products p set sort_order = o.rn
from (select id, row_number() over (partition by household_id order by created_at, name) as rn from public.products) o
where o.id = p.id;

grant insert (sort_order), update (sort_order) on public.products to authenticated;
