-- wj^xjh · 微博式动态：图片 + 点赞
-- 在 Supabase 控制台 SQL Editor 里整段执行一次。

-- 1) 笔记加图片字段（存 Supabase Storage 的公开地址）
alter table public.notes add column if not exists image_path text;

-- 2) 点赞表
create table if not exists public.likes (
  note_id uuid not null references public.notes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (note_id, user_id)
);
alter table public.likes enable row level security;

drop policy if exists likes_select on public.likes;
create policy likes_select on public.likes
  for select to authenticated
  using (public.can_read_note(note_id, auth.uid()));

drop policy if exists likes_insert on public.likes;
create policy likes_insert on public.likes
  for insert to authenticated
  with check (user_id = auth.uid() and public.can_read_note(note_id, auth.uid()));

drop policy if exists likes_delete on public.likes;
create policy likes_delete on public.likes
  for delete to authenticated using (user_id = auth.uid());

-- 3) 图片存储桶（公开读取，仅本人可传）
insert into storage.buckets (id, name, public)
values ('photos', 'photos', true)
on conflict (id) do nothing;

drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects
  for select to public using (bucket_id = 'photos');

drop policy if exists photos_write on storage.objects;
create policy photos_write on storage.objects
  for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists photos_delete on storage.objects;
create policy photos_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'photos' and owner = auth.uid());
