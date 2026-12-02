-- wj^xjh · 通知（ping）
-- 在 Supabase 控制台 → SQL Editor 整段执行一次即可。

create table if not exists public.pings (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references auth.users on delete cascade,
  receiver uuid not null references auth.users on delete cascade,
  kind text not null default 'text',
  body text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists pings_receiver_idx on public.pings (receiver, created_at desc);
create index if not exists pings_sender_idx on public.pings (sender, created_at desc);

alter table public.pings enable row level security;

-- 只有好友之间可以发通知
drop policy if exists pings_insert on public.pings;
create policy pings_insert on public.pings
  for insert to authenticated
  with check (sender = auth.uid() and public.are_friends(sender, receiver));

-- 收发双方都能看到自己的通知
drop policy if exists pings_select on public.pings;
create policy pings_select on public.pings
  for select to authenticated
  using (receiver = auth.uid() or sender = auth.uid());

-- 只有接收方能标记已读
drop policy if exists pings_update on public.pings;
create policy pings_update on public.pings
  for update to authenticated
  using (receiver = auth.uid())
  with check (receiver = auth.uid());

-- 打开实时推送（重复执行也不会报错）
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pings'
  ) then
    execute 'alter publication supabase_realtime add table public.pings';
  end if;
end $$;
