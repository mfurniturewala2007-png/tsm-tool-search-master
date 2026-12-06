-- Store allowed admin email in app_config (hosted Supabase disallows ALTER DATABASE SET custom GUC)
create table if not exists public.app_config (
  key text primary key,
  value text not null
);

alter table public.app_config enable row level security;

insert into public.app_config (key, value)
values ('admin_email', 'mfurniturewala2007@gmail.com')
on conflict (key) do update set value = excluded.value;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    auth.role() = 'authenticated'
    and exists (
      select 1
      from public.app_config cfg
      where cfg.key = 'admin_email'
        and lower(coalesce(auth.jwt() ->> 'email', '')) = lower(cfg.value)
    );
$$;
