-- Step 1: products table with crop geometry, image_path/image_kind, and product-images bucket

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid not null references public.catalogs(id) on delete cascade,
  page int not null,
  product_index int not null default 0,
  title text not null,
  part_nos text[] not null default '{}',
  bbox_x0 double precision not null default 0,
  bbox_y0 double precision not null default 0,
  bbox_x1 double precision not null default 1,
  bbox_y1 double precision not null default 1,
  image_path text null,
  image_kind text null check (image_kind in ('crop', 'page', 'none')),
  created_at timestamptz not null default now(),
  unique (catalog_id, page, product_index)
);

alter table public.catalogs
  add column if not exists pictures_pages_done int not null default 0,
  add column if not exists pictures_status text not null default 'none'
    check (pictures_status in ('none', 'processing', 'ready', 'failed'));

create index if not exists idx_products_catalog_page on public.products(catalog_id, page);

alter table public.products enable row level security;

create policy "Admin full access on products"
  on public.products for all
  using (public.is_admin())
  with check (public.is_admin());

insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', false)
on conflict (id) do nothing;

create policy "Admin full access on product-images bucket"
  on storage.objects for all
  using (bucket_id = 'product-images' and public.is_admin())
  with check (bucket_id = 'product-images' and public.is_admin());
