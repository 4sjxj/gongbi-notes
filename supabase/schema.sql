-- 共笔 · Supabase 初始化脚本
-- 在 Supabase 控制台 SQL Editor 中整段执行一次即可。

-- ========== 表结构 ==========
create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text unique not null,
  created_at timestamptz not null default now()
);

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users on delete cascade,
  title text not null default '',
  content text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester uuid not null references auth.users on delete cascade,
  addressee uuid not null references auth.users on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  unique (requester, addressee)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes on delete cascade,
  author uuid not null references auth.users on delete cascade,
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists notes_owner_idx on public.notes (owner, updated_at desc);
create index if not exists comments_note_idx on public.comments (note_id, created_at);

-- ========== 判断函数（security definer，避免策略内部递归） ==========
create or replace function public.are_friends(a uuid, b uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester = a and f.addressee = b) or (f.requester = b and f.addressee = a))
  );
$$;

create or replace function public.can_read_note(p_note uuid, p_user uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.notes n
    where n.id = p_note
      and (n.owner = p_user or public.are_friends(p_user, n.owner))
  );
$$;

-- ========== 行级安全 ==========
alter table public.profiles    enable row level security;
alter table public.notes       enable row level security;
alter table public.friendships enable row level security;
alter table public.comments    enable row level security;

-- profiles：登录用户可查（用于按用户名搜索好友），只能写自己的
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated using (true);

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated with check (id = auth.uid());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- notes：自己可读写；已接受好友可读，不能改
drop policy if exists notes_select on public.notes;
create policy notes_select on public.notes
  for select to authenticated
  using (owner = auth.uid() or public.are_friends(auth.uid(), owner));

drop policy if exists notes_insert on public.notes;
create policy notes_insert on public.notes
  for insert to authenticated with check (owner = auth.uid());

drop policy if exists notes_update on public.notes;
create policy notes_update on public.notes
  for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());

drop policy if exists notes_delete on public.notes;
create policy notes_delete on public.notes
  for delete to authenticated using (owner = auth.uid());

-- friendships：只能查看与自己相关的记录；发给自己的申请才能被接受
drop policy if exists friendships_select on public.friendships;
create policy friendships_select on public.friendships
  for select to authenticated
  using (requester = auth.uid() or addressee = auth.uid());

drop policy if exists friendships_insert on public.friendships;
create policy friendships_insert on public.friendships
  for insert to authenticated
  with check (requester = auth.uid() and addressee <> auth.uid());

drop policy if exists friendships_update on public.friendships;
create policy friendships_update on public.friendships
  for update to authenticated
  using (addressee = auth.uid()) with check (addressee = auth.uid());

drop policy if exists friendships_delete on public.friendships;
create policy friendships_delete on public.friendships
  for delete to authenticated
  using (requester = auth.uid() or addressee = auth.uid());

-- comments：能读到这条笔记的人才能看留言；只有本人能写、且必须能读该笔记
drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments
  for select to authenticated
  using (public.can_read_note(note_id, auth.uid()));

drop policy if exists comments_insert on public.comments;
create policy comments_insert on public.comments
  for insert to authenticated
  with check (author = auth.uid() and public.can_read_note(note_id, auth.uid()));

drop policy if exists comments_delete on public.comments;
create policy comments_delete on public.comments
  for delete to authenticated using (author = auth.uid());
