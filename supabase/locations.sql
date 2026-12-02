-- 共笔 / wj^xjh · 位置共享表
-- 在 Supabase 控制台 SQL Editor 里整段执行一次。

create table if not exists public.locations (
  user_id uuid primary key references auth.users on delete cascade,
  lat double precision not null,
  lng double precision not null,
  accuracy double precision,
  updated_at timestamptz not null default now()
);

alter table public.locations enable row level security;

drop policy if exists loc_insert on public.locations;
create policy loc_insert on public.locations
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists loc_update on public.locations;
create policy loc_update on public.locations
  for update to authenticated using (user_id = auth.uid());

drop policy if exists loc_select on public.locations;
create policy loc_select on public.locations
  for select to authenticated
  using (user_id = auth.uid() or public.are_friends(user_id, auth.uid()));
