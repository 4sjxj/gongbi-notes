-- 首页心情卡片用：一人一行
create table if not exists public.moods (
  user_id uuid primary key references auth.users on delete cascade,
  mood text not null,
  updated_at timestamptz not null default now()
);

alter table public.moods enable row level security;

drop policy if exists moods_select on public.moods;
create policy moods_select on public.moods
  for select to authenticated
  using (user_id = auth.uid() or public.are_friends(auth.uid(), user_id));

drop policy if exists moods_insert on public.moods;
create policy moods_insert on public.moods
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists moods_update on public.moods;
create policy moods_update on public.moods
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
