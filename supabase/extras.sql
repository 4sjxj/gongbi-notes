-- wj^xjh · 心愿小纸条 + 经期记录
-- 在 Supabase 控制台 → SQL Editor 整段执行一次即可。

-- ========== 心愿小纸条 ==========
create table if not exists public.wishes (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references auth.users on delete cascade,
  receiver uuid not null references auth.users on delete cascade,
  content text not null default '',
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now(),
  done_at timestamptz
);

create index if not exists wishes_receiver_idx on public.wishes (receiver, created_at desc);
create index if not exists wishes_sender_idx on public.wishes (sender, created_at desc);

alter table public.wishes enable row level security;

drop policy if exists wishes_insert on public.wishes;
create policy wishes_insert on public.wishes
  for insert to authenticated
  with check (sender = auth.uid() and public.are_friends(sender, receiver));

drop policy if exists wishes_select on public.wishes;
create policy wishes_select on public.wishes
  for select to authenticated
  using (sender = auth.uid() or receiver = auth.uid());

drop policy if exists wishes_update on public.wishes;
create policy wishes_update on public.wishes
  for update to authenticated
  using (sender = auth.uid() or receiver = auth.uid())
  with check (sender = auth.uid() or receiver = auth.uid());

drop policy if exists wishes_delete on public.wishes;
create policy wishes_delete on public.wishes
  for delete to authenticated
  using (sender = auth.uid());

-- ========== 经期记录（只有自己能看到） ==========
create table if not exists public.cycles (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users on delete cascade,
  start_date date not null,
  end_date date,
  flow text default 'medium' check (flow in ('light', 'medium', 'heavy')),
  mood text default '',
  symptoms text[] default '{}',
  note text default '',
  created_at timestamptz not null default now()
);

create index if not exists cycles_owner_idx on public.cycles (owner, start_date desc);

alter table public.cycles enable row level security;

drop policy if exists cycles_all on public.cycles;
create policy cycles_all on public.cycles
  for all to authenticated
  using (owner = auth.uid())
  with check (owner = auth.uid());
