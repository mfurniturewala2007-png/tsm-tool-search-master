-- ToolFinder initial schema, indexes, and RLS

create extension if not exists vector;
create extension if not exists pg_trgm;

-- Helper: single allowed admin email configured via Postgres setting `app.admin_email`
-- Example setup in Supabase SQL editor:
--   alter database postgres set app.admin_email = 'you@example.com';
create or replace function public.is_admin()
returns boolean
language sql
stable
as $$
  select
    auth.role() = 'authenticated'
    and nullif(current_setting('app.admin_email', true), '') is not null
    and lower(coalesce(auth.jwt() ->> 'email', '')) = lower(current_setting('app.admin_email', true));
$$;

create table if not exists public.brands (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  part_regex text null,
  created_at timestamptz not null default now()
);

create table if not exists public.catalogs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete restrict,
  name text not null,
  year int null,
  file_path text not null,
  page_count int not null default 0,
  pages_done int not null default 0,
  empty_pages int not null default 0,
  empty_page_numbers int[] not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'processing', 'ready', 'failed')),
  error_message text null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.chunks (
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid not null references public.catalogs(id) on delete cascade,
  page int not null,
  chunk_index int not null default 0,
  content text not null,
  part_nos text[] not null default '{}',
  embedding vector(768),
  tsv tsvector generated always as (to_tsvector('english', content)) stored,
  unique (catalog_id, page, chunk_index)
);

create table if not exists public.parts (
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid not null references public.catalogs(id) on delete cascade,
  chunk_id uuid not null references public.chunks(id) on delete cascade,
  page int not null,
  part_no text not null,
  part_no_norm text not null,
  context text not null
);

create table if not exists public.synonyms (
  id uuid primary key default gen_random_uuid(),
  canonical text not null unique,
  aliases text[] not null default '{}'
);

-- v2 hook: leave empty, no UI in v1
create table if not exists public.prices (
  id uuid primary key default gen_random_uuid(),
  part_no text not null,
  brand_id uuid not null references public.brands(id) on delete cascade,
  mrp numeric null,
  dealer_price numeric null,
  currency text not null default 'INR',
  updated_at timestamptz not null default now(),
  unique (part_no, brand_id)
);

-- Indexes
create index if not exists idx_catalogs_brand_id on public.catalogs(brand_id);
create index if not exists idx_catalogs_active_status on public.catalogs(is_active, status);

create index if not exists idx_chunks_catalog_page on public.chunks(catalog_id, page);
create index if not exists idx_chunks_tsv on public.chunks using gin(tsv);
create index if not exists idx_chunks_embedding on public.chunks using hnsw(embedding vector_cosine_ops);

create index if not exists idx_parts_part_no_norm on public.parts(part_no_norm);
create index if not exists idx_parts_part_no_norm_trgm on public.parts using gin(part_no_norm gin_trgm_ops);
create index if not exists idx_parts_catalog_page on public.parts(catalog_id, page);

-- RLS
alter table public.brands enable row level security;
alter table public.catalogs enable row level security;
alter table public.chunks enable row level security;
alter table public.parts enable row level security;
alter table public.synonyms enable row level security;
alter table public.prices enable row level security;

create policy "Admin full access on brands"
  on public.brands for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admin full access on catalogs"
  on public.catalogs for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admin full access on chunks"
  on public.chunks for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admin full access on parts"
  on public.parts for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admin full access on synonyms"
  on public.synonyms for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admin full access on prices"
  on public.prices for all
  using (public.is_admin())
  with check (public.is_admin());

-- Private storage bucket for catalog PDFs
insert into storage.buckets (id, name, public)
values ('catalogs', 'catalogs', false)
on conflict (id) do nothing;

create policy "Admin full access on catalogs bucket"
  on storage.objects for all
  using (bucket_id = 'catalogs' and public.is_admin())
  with check (bucket_id = 'catalogs' and public.is_admin());
