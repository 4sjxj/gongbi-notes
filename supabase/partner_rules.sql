-- wj^xjh · 情侣规则：只能有一个对象 + 经期记录双方可见
-- 在 Supabase 控制台 → SQL Editor 整段执行一次即可。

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
