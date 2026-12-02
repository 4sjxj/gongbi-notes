-- wj^xjh · 一次性建好「心愿小纸条 + 经期记录 + 情侣规则」
-- 在 Supabase 控制台 → SQL Editor 整段执行一次即可（可重复执行）。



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



-- 1) 经期记录：本人和当前对象都能看（其他任何人看不到）
drop policy if exists cycles_all on public.cycles;
drop policy if exists cycles_select on public.cycles;
drop policy if exists cycles_insert on public.cycles;
drop policy if exists cycles_update on public.cycles;
drop policy if exists cycles_delete on public.cycles;

create policy cycles_select on public.cycles
  for select to authenticated
  using (owner = auth.uid() or public.are_friends(auth.uid(), owner));

create policy cycles_insert on public.cycles
  for insert to authenticated
  with check (owner = auth.uid());

create policy cycles_update on public.cycles
  for update to authenticated
  using (owner = auth.uid())
  with check (owner = auth.uid());

create policy cycles_delete on public.cycles
  for delete to authenticated
  using (owner = auth.uid());

-- 2) 一个人只能有一个对象：已经确定关系后，再接受/新增第二段关系会被拦下
create or replace function public.enforce_single_partner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  if coalesce(new.status, '') <> 'accepted' then
    return new;
  end if;

  select count(*) into n
  from public.friendships f
  where f.status = 'accepted'
    and f.id is distinct from new.id
    and (
      f.requester in (new.requester, new.addressee)
      or f.addressee in (new.requester, new.addressee)
    );

  if n > 0 then
    raise exception '只能有一个对象：你们已经有确定关系了';
  end if;

  return new;
end $$;

drop trigger if exists friendships_single_partner on public.friendships;
create trigger friendships_single_partner
  before insert or update on public.friendships
  for each row execute function public.enforce_single_partner();
