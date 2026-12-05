-- 房间存在时间：创建时自定义，1 小时 ~ 30 天（720 小时）
-- 到期后自动销毁；可在 SQL Editor 重复执行

alter table public.rooms add column if not exists expires_at timestamptz;

update public.rooms
set expires_at = now() + interval '30 days'
where expires_at is null;

alter table public.rooms alter column expires_at set default (now() + interval '24 hours');
alter table public.rooms alter column expires_at set not null;

create index if not exists rooms_expires_idx on public.rooms (expires_at);

create or replace function public.is_room_active(p_room uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.rooms
    where id = p_room and expires_at > now()
  );
$$;

-- 过期房间不再可见
drop policy if exists "rooms_select_member" on public.rooms;
create policy "rooms_select_member" on public.rooms
  for select using (public.is_room_member(id) and public.is_room_active(id));

-- 过期房间的消息也不再可读写
drop policy if exists "messages_select_member" on public.messages;
create policy "messages_select_member" on public.messages
  for select using (public.is_room_member(room_id) and public.is_room_active(room_id));

drop policy if exists "messages_insert_member" on public.messages;
create policy "messages_insert_member" on public.messages
  for insert with check (
    public.is_room_member(room_id)
    and public.is_room_active(room_id)
    and auth.uid() = user_id
    and kind in ('text', 'screenshot')
  );

-- 创建房间时传入存在小时数（默认 24 小时，最大 720）
drop function if exists public.create_room(int, text);

create or replace function public.create_room(
  p_max int default 2,
  p_name text default '用户',
  p_ttl_hours int default 24
)
returns public.rooms
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room public.rooms;
  v_code text;
  v_hours int := greatest(1, least(720, coalesce(p_ttl_hours, 24)));
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.rooms (code, owner_id, max_members, expires_at)
  values (
    v_code,
    auth.uid(),
    greatest(2, least(50, coalesce(p_max, 2))),
    now() + make_interval(hours => v_hours)
  )
  returning * into v_room;

  insert into public.room_members (room_id, user_id, display_name)
  values (v_room.id, auth.uid(), coalesce(nullif(trim(p_name), ''), '用户'));

  return v_room;
end;
$$;

-- 加入时若房间已过期，直接清理并按不存在处理
create or replace function public.join_room(p_code text, p_name text default '用户')
returns public.rooms
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room public.rooms;
  v_count int;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  select * into v_room from public.rooms where code = upper(trim(p_code));
  if v_room.id is null then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  if v_room.expires_at <= now() then
    delete from public.rooms where id = v_room.id;
    raise exception 'ROOM_NOT_FOUND';
  end if;

  if exists (
    select 1 from public.room_members
    where room_id = v_room.id and user_id = auth.uid()
  ) then
    update public.room_members
      set display_name = coalesce(nullif(trim(p_name), ''), display_name)
      where room_id = v_room.id and user_id = auth.uid();
    return v_room;
  end if;

  select count(*) into v_count from public.room_members where room_id = v_room.id;
  if v_count >= v_room.max_members then
    raise exception 'ROOM_FULL';
  end if;

  insert into public.room_members (room_id, user_id, display_name)
  values (v_room.id, auth.uid(), coalesce(nullif(trim(p_name), ''), '用户'));

  return v_room;
end;
$$;

create or replace function public.purge_expired_rooms()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  delete from public.rooms where expires_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.purge_rooms()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.purge_logged_out_rooms();
  perform public.purge_expired_rooms();
end;
$$;

revoke all on function public.is_room_active(uuid) from public;
revoke all on function public.create_room(int, text, int) from public;
revoke all on function public.join_room(text, text) from public;
revoke all on function public.purge_expired_rooms() from public;
revoke all on function public.purge_rooms() from public;

grant execute on function public.is_room_active(uuid) to authenticated;
grant execute on function public.create_room(int, text, int) to authenticated;
grant execute on function public.join_room(text, text) to authenticated;

-- 定时清理：同时处理"退出登录超时"和"房间到期"
select cron.unschedule('vesper-purge-logged-out-rooms')
where exists (
  select 1 from cron.job where jobname = 'vesper-purge-logged-out-rooms'
);

select cron.unschedule('vesper-purge-rooms')
where exists (
  select 1 from cron.job where jobname = 'vesper-purge-rooms'
);

select cron.schedule(
  'vesper-purge-rooms',
  '* * * * *',
  $$select public.purge_rooms();$$
);
