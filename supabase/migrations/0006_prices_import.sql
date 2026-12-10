-- Price list import support: normalized part_no lookup, discount, source tracking, and price_lists metadata

create table if not exists public.price_lists (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete cascade,
  name text not null,
  file_type text not null check (file_type in ('excel', 'csv', 'pdf')),
  row_count int not null default 0,
  created_at timestamptz not null default now()
);

alter table public.prices
  add column if not exists part_no_norm text not null default '',
  add column if not exists discount_pct numeric null,
  add column if not exists description text null,
  add column if not exists source_file text null,
  add column if not exists price_list_id uuid null references public.price_lists(id) on delete cascade;

update public.prices
set part_no_norm = upper(regexp_replace(part_no, '[\s\-._]+', '', 'g'))
where part_no_norm = '';

create index if not exists idx_prices_part_no_norm on public.prices(part_no_norm);
create unique index if not exists idx_prices_brand_part_norm on public.prices(brand_id, part_no_norm);

alter table public.price_lists enable row level security;

create policy "Admin full access on price_lists"
  on public.price_lists for all
  using (public.is_admin())
  with check (public.is_admin());
