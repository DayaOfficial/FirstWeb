-- ============================================================
-- SECURITY HARDENING RLS & PRIVILEGE ESCALATION FIX
-- Jalankan SEKALI di Supabase SQL Editor. Idempoten.
-- ============================================================

-- 1. Sinkronkan role & status dari public.profiles ke auth.users.raw_app_meta_data
--    (raw_app_meta_data HANYA bisa diubah oleh server/service_role, BUKAN oleh user!)
update auth.users u
set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object(
    'role', coalesce(p.role, 'user'),
    'status', coalesce(p.status, 'pending')
  )
from public.profiles p
where u.id = p.id;

-- Pastikan owner utama selalu punya app_metadata role=owner
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || '{"role":"owner","status":"approved"}'::jsonb
where email = 'dayamartweb@gmail.com';

-- 2. Perbaiki is_owner() agar membaca raw_app_meta_data (aman dari manipulasi JWT user_metadata)
create or replace function public.is_owner() returns boolean
language sql stable security definer
set search_path = public, auth
as $$
  select exists (
    select 1 from auth.users
    where id = auth.uid()
    and raw_app_meta_data->>'role' = 'owner'
  );
$$;

-- 3. Cegah member biasa mengubah kolom role / status / approved_at pada profiles via REST client
create or replace function public.protect_profile_privileged_cols()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_user in ('postgres', 'supabase_admin')
     or coalesce(auth.role(), '') = 'service_role'
     or public.is_owner() then
    return new;
  end if;

  if new.role is distinct from old.role
     or new.status is distinct from old.status
     or new.approved_at is distinct from old.approved_at then
    raise exception 'Forbidden: tidak dapat mengubah role atau status akun';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_profile_cols on public.profiles;
create trigger trg_protect_profile_cols
  before update on public.profiles
  for each row execute function public.protect_profile_privileged_cols();

-- 4. Ketatkan RLS tabel sensitif (settings, provider_balances, sync_logs, notifications)
alter table public.settings enable row level security;
drop policy if exists sel_auth on public.settings;
drop policy if exists own_write on public.settings;
drop policy if exists settings_owner_all on public.settings;
create policy settings_owner_all on public.settings
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

do $$
declare t text;
begin
  foreach t in array array['provider_balances', 'sync_logs', 'notifications']
  loop
    if exists (select 1 from pg_tables where schemaname = 'public' and tablename = t) then
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists sel_auth on public.%I', t);
      execute format('drop policy if exists own_write on public.%I', t);
      execute format('drop policy if exists owner_only on public.%I', t);
      execute format(
        'create policy owner_only on public.%I for all to authenticated using (public.is_owner()) with check (public.is_owner())',
        t
      );
    end if;
  end loop;
end $$;

-- 5. Ketatkan RLS tabel profiles (user hanya bisa lihat profil sendiri kecuali owner)
do $$
declare pol record;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'profiles'
  loop
    execute format('drop policy if exists %I on public.profiles', pol.policyname);
  end loop;
end $$;

alter table public.profiles enable row level security;
create policy profiles_sel on public.profiles
  for select to authenticated
  using (auth.uid() = id or public.is_owner());
create policy profiles_ins on public.profiles
  for insert to authenticated
  with check (auth.uid() = id and coalesce(role, 'user') = 'user' and coalesce(status, 'pending') = 'pending');
create policy profiles_upd on public.profiles
  for update to authenticated
  using (auth.uid() = id or public.is_owner())
  with check (auth.uid() = id or public.is_owner());
create policy profiles_del on public.profiles
  for delete to authenticated
  using (public.is_owner() and id <> auth.uid());

-- 6. Ketatkan RLS tabel orders (member hanya SELECT order miliknya; INSERT/UPDATE hanya via server API / owner)
do $$
declare pol record;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'orders'
  loop
    execute format('drop policy if exists %I on public.orders', pol.policyname);
  end loop;
end $$;

alter table public.orders enable row level security;
create policy orders_sel on public.orders
  for select to authenticated
  using (public.is_owner() or user_id = auth.uid());
create policy orders_ins on public.orders
  for insert to authenticated
  with check (public.is_owner());
create policy orders_upd on public.orders
  for update to authenticated
  using (public.is_owner())
  with check (public.is_owner());
create policy orders_del on public.orders
  for delete to authenticated
  using (public.is_owner());

-- 7. Tabel publik storefront (faqs, social_links, banners, products, dll): SELECT aman, WRITE hanya owner
do $$
declare t text;
begin
  foreach t in array array[
    'products', 'product_plans', 'game_input_templates',
    'nokos_apps', 'nokos_countries', 'faqs', 'social_links', 'banners'
  ]
  loop
    if exists (select 1 from pg_tables where schemaname = 'public' and tablename = t) then
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists sel_auth on public.%I', t);
      execute format('drop policy if exists sel_public on public.%I', t);
      execute format('drop policy if exists own_write on public.%I', t);
      execute format('create policy sel_public on public.%I for select to anon, authenticated using (true)', t);
      execute format('create policy own_write on public.%I for all to authenticated using (public.is_owner()) with check (public.is_owner())', t);
    end if;
  end loop;
end $$;

-- 8. Ketatkan Storage bucket policies (member hanya bisa kelola avatar di folder auth.uid() sendiri)
drop policy if exists storage_read on storage.objects;
create policy storage_read on storage.objects
  for select to public
  using (bucket_id in ('brand-logos', 'avatars', 'banners', 'products'));

drop policy if exists storage_write on storage.objects;
create policy storage_write on storage.objects
  for insert to authenticated
  with check (
    (bucket_id in ('brand-logos', 'banners', 'products') and public.is_owner())
    or (bucket_id = 'avatars' and (public.is_owner() or (storage.foldername(name))[1] = auth.uid()::text))
  );

drop policy if exists storage_upd on storage.objects;
create policy storage_upd on storage.objects
  for update to authenticated
  using (
    (bucket_id in ('brand-logos', 'banners', 'products') and public.is_owner())
    or (bucket_id = 'avatars' and (public.is_owner() or (storage.foldername(name))[1] = auth.uid()::text))
  )
  with check (
    (bucket_id in ('brand-logos', 'banners', 'products') and public.is_owner())
    or (bucket_id = 'avatars' and (public.is_owner() or (storage.foldername(name))[1] = auth.uid()::text))
  );

drop policy if exists storage_del on storage.objects;
create policy storage_del on storage.objects
  for delete to authenticated
  using (
    (bucket_id in ('brand-logos', 'banners', 'products') and public.is_owner())
    or (bucket_id = 'avatars' and (public.is_owner() or (storage.foldername(name))[1] = auth.uid()::text))
  );
