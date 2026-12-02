-- wj^xjh · 恋爱记录（moments）+ 恋爱起点日期
-- 在 Supabase 控制台 → SQL Editor 整段执行一次即可。

-- 1) 在一起的日期（默认 10.10）
alter table public.profiles
  add column if not exists love_start date default '2025-10-10';

-- 2) 恋爱记录：照片 + 文字 + 日期
create table if not exists public.moments (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users on delete cascade,
  image_path text not null,
  caption text not null default '',
  happened_at date not null default current_date,
  created_at timestamptz not null default now()
);

create index if not exists moments_owner_idx on public.moments (owner, happened_at desc);

alter table public.moments enable row level security;

drop policy if exists moments_insert on public.moments;
create policy moments_insert on public.moments
  for insert to authenticated
  with check (owner = auth.uid());

drop policy if exists moments_select on public.moments;
create policy moments_select on public.moments
  for select to authenticated
  using (owner = auth.uid() or public.are_friends(auth.uid(), owner));

drop policy if exists moments_update on public.moments;
create policy moments_update on public.moments
  for update to authenticated
  using (owner = auth.uid())
  with check (owner = auth.uid());

drop policy if exists moments_delete on public.moments;
create policy moments_delete on public.moments
  for delete to authenticated
  using (owner = auth.uid());

-- 3) 生日/起点日期允许本人修改
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());
