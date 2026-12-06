-- Search RPC functions for strict part-number search (5a) and hybrid RRF search (5)

create or replace function public.search_parts_exact(
  p_part_norm text,
  p_catalog_id uuid default null,
  p_brand_id uuid default null
)
returns table (
  part_id uuid,
  part_no text,
  part_no_norm text,
  context text,
  page int,
  catalog_id uuid,
  catalog_name text,
  catalog_year int,
  file_path text,
  brand_id uuid,
  brand_name text
)
language sql
stable
as $$
  select
    p.id as part_id,
    p.part_no,
    p.part_no_norm,
    p.context,
    p.page,
    c.id as catalog_id,
    c.name as catalog_name,
    c.year as catalog_year,
    c.file_path,
    b.id as brand_id,
    b.name as brand_name
  from public.parts p
  join public.catalogs c on c.id = p.catalog_id
  join public.brands b on b.id = c.brand_id
  where c.is_active = true
    and c.status = 'ready'
    and p.part_no_norm = p_part_norm
    and (p_catalog_id is null or c.id = p_catalog_id)
    and (p_brand_id is null or b.id = p_brand_id)
  order by c.name asc, p.page asc, p.id asc;
$$;

create or replace function public.search_parts_similar(
  p_part_norm text,
  p_catalog_id uuid default null,
  p_brand_id uuid default null,
  p_limit int default 10
)
returns table (
  part_id uuid,
  part_no text,
  part_no_norm text,
  context text,
  page int,
  catalog_id uuid,
  catalog_name text,
  catalog_year int,
  file_path text,
  brand_id uuid,
  brand_name text,
  sim real
)
language sql
stable
as $$
  select
    p.id as part_id,
    p.part_no,
    p.part_no_norm,
    p.context,
    p.page,
    c.id as catalog_id,
    c.name as catalog_name,
    c.year as catalog_year,
    c.file_path,
    b.id as brand_id,
    b.name as brand_name,
    similarity(p.part_no_norm, p_part_norm) as sim
  from public.parts p
  join public.catalogs c on c.id = p.catalog_id
  join public.brands b on b.id = c.brand_id
  where c.is_active = true
    and c.status = 'ready'
    and p.part_no_norm <> p_part_norm
    and (
      p.part_no_norm like p_part_norm || '%'
      or similarity(p.part_no_norm, p_part_norm) >= 0.6
    )
    and (p_catalog_id is null or c.id = p_catalog_id)
    and (p_brand_id is null or b.id = p_brand_id)
  order by similarity(p.part_no_norm, p_part_norm) desc, p.part_no_norm asc, c.name asc, p.page asc
  limit p_limit;
$$;

create or replace function public.search_chunks_hybrid(
  p_fts_query text,
  p_trgm_query text,
  p_embedding vector(768),
  p_spec_terms text[] default '{}',
  p_catalog_id uuid default null,
  p_brand_id uuid default null,
  p_limit int default 20,
  p_offset int default 0
)
returns table (
  chunk_id uuid,
  catalog_id uuid,
  catalog_name text,
  catalog_year int,
  file_path text,
  brand_id uuid,
  brand_name text,
  page int,
  part_nos text[],
  snippet text,
  content text,
  score double precision
)
language sql
stable
as $$
  with active_chunks as (
    select
      ch.id,
      ch.catalog_id,
      ch.page,
      ch.content,
      ch.part_nos,
      ch.embedding,
      ch.tsv,
      c.name as catalog_name,
      c.year as catalog_year,
      c.file_path,
      b.id as brand_id,
      b.name as brand_name
    from public.chunks ch
    join public.catalogs c on c.id = ch.catalog_id
    join public.brands b on b.id = c.brand_id
    where c.is_active = true
      and c.status = 'ready'
      and (p_catalog_id is null or c.id = p_catalog_id)
      and (p_brand_id is null or b.id = p_brand_id)
  ),
  fts_query as (
    select websearch_to_tsquery('english', coalesce(nullif(trim(p_fts_query), ''), 'tool')) as q
  ),
  fts_hits as (
    select
      ac.id,
      row_number() over (order by ts_rank_cd(ac.tsv, fq.q) desc) as rnk
    from active_chunks ac, fts_query fq
    where nullif(trim(p_fts_query), '') is not null
      and ac.tsv @@ fq.q
    limit 60
  ),
  part_hits as (
    select
      p.chunk_id as id,
      row_number() over (order by max(similarity(p.part_no_norm, p_trgm_query)) desc) as rnk
    from public.parts p
    join active_chunks ac on ac.id = p.chunk_id
    where length(coalesce(p_trgm_query, '')) >= 2
      and (
        p.part_no_norm = p_trgm_query
        or similarity(p.part_no_norm, p_trgm_query) >= 0.35
      )
    group by p.chunk_id
    limit 60
  ),
  vec_hits as (
    select
      ac.id,
      row_number() over (order by ac.embedding <=> p_embedding asc) as rnk
    from active_chunks ac
    where p_embedding is not null
      and ac.embedding is not null
    limit 60
  ),
  combined as (
    select
      ac.id,
      ac.catalog_id,
      ac.catalog_name,
      ac.catalog_year,
      ac.file_path,
      ac.brand_id,
      ac.brand_name,
      ac.page,
      ac.part_nos,
      ac.content,
      (
        coalesce(1.0 / (60.0 + f.rnk), 0.0) +
        coalesce(1.0 / (60.0 + p.rnk), 0.0) +
        coalesce(1.0 / (60.0 + v.rnk), 0.0) +
        coalesce((
          select count(*)::double precision * 0.015
          from unnest(p_spec_terms) st
          where position(lower(st) in lower(ac.content)) > 0
        ), 0.0)
      ) as rrf_score
    from active_chunks ac
    left join fts_hits f on f.id = ac.id
    left join part_hits p on p.id = ac.id
    left join vec_hits v on v.id = ac.id
    where f.id is not null or p.id is not null or v.id is not null
  ),
  capped_per_page as (
    select
      *,
      row_number() over (partition by catalog_id, page order by rrf_score desc) as page_rnk
    from combined
  )
  select
    cp.id as chunk_id,
    cp.catalog_id,
    cp.catalog_name,
    cp.catalog_year,
    cp.file_path,
    cp.brand_id,
    cp.brand_name,
    cp.page,
    cp.part_nos,
    ts_headline(
      'english',
      cp.content,
      fq.q,
      'MaxFragments=2, MaxWords=28, MinWords=8, StartSel=<mark>, StopSel=</mark>'
    ) as snippet,
    cp.content,
    cp.rrf_score as score
  from capped_per_page cp, fts_query fq
  where cp.page_rnk <= 2
  order by cp.rrf_score desc
  limit p_limit
  offset p_offset;
$$;
