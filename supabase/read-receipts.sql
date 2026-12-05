-- 已读回执：记录每个成员最后一次读到的时间
alter table public.room_members
  add column if not exists last_read_at timestamptz not null default now();

-- 实时更新需要完整旧记录，便于按房间过滤
alter table public.room_members replica identity full;

create or replace function public.mark_read(p_room uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  update public.room_members
    set last_read_at = now()
    where room_id = p_room and user_id = auth.uid();
end;
$$;

revoke all on function public.mark_read(uuid) from public;
grant execute on function public.mark_read(uuid) to authenticated;

-- 把成员表加入实时推送，成员读取后其他人能立即看到已读状态
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      execute 'alter publication supabase_realtime add table public.room_members';
    exception
      when duplicate_object then null;
    end;
  end if;
end;
$$;
