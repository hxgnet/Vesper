-- Vesper：临时房间聊天（创建 / 凭 ID 加入 / 实时消息 / 退出即删）
-- 全新安装：依次执行 schema.sql、media.sql（媒体）、logout-expiry.sql（退出登录销毁）、room-ttl.sql（房间有效期）

drop table if exists public.media_blobs cascade;
drop table if exists public.messages cascade;
drop table if exists public.room_members cascade;
drop table if exists public.rooms cascade;
drop table if exists public.conversations cascade;

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  owner_id uuid not null references auth.users (id) on delete cascade,
  max_members int not null default 2 check (max_members between 2 and 50),
  created_at timestamptz not null default now()
);

create table public.room_members (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null default '用户',
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  content text not null,
  kind text not null default 'text' check (kind in ('text', 'screenshot')),
  reply_to uuid references public.messages (id) on delete set null,
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create index messages_room_created_idx on public.messages (room_id, created_at);
create index room_members_user_idx on public.room_members (user_id);

-- 让 DELETE 事件带上完整旧记录，便于实时同步删除
alter table public.messages replica identity full;
alter table public.room_members replica identity full;

-- 成员判断用 security definer，避免 RLS 在 room_members 上递归
create or replace function public.is_room_member(p_room uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.room_members
    where room_id = p_room and user_id = auth.uid()
  );
$$;

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.messages enable row level security;

create policy "rooms_select_member" on public.rooms
  for select using (public.is_room_member(id));

create policy "members_select_member" on public.room_members
  for select using (public.is_room_member(room_id));

create policy "messages_select_member" on public.messages
  for select using (public.is_room_member(room_id));

create policy "messages_insert_member" on public.messages
  for insert with check (
    public.is_room_member(room_id) and auth.uid() = user_id
  );

grant select on public.rooms to authenticated;
grant select on public.room_members to authenticated;
grant select, insert on public.messages to authenticated;

-- 创建房间：返回房间信息（含聊天 ID）
create or replace function public.create_room(p_max int default 2, p_name text default '用户')
returns public.rooms
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room public.rooms;
  v_code text;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.rooms (code, owner_id, max_members)
  values (v_code, auth.uid(), greatest(2, least(50, coalesce(p_max, 2))))
  returning * into v_room;

  insert into public.room_members (room_id, user_id, display_name)
  values (v_room.id, auth.uid(), coalesce(nullif(trim(p_name), ''), '用户'));

  return v_room;
end;
$$;

-- 凭 ID 加入房间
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

-- 退出：删除自己发的消息、引用自己消息的回复、@自己的消息，再移除成员
create or replace function public.leave_room(p_room uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if not public.is_room_member(p_room) then
    raise exception 'NOT_MEMBER';
  end if;

  delete from public.messages m
  where m.room_id = p_room
    and (
      m.user_id = auth.uid()
      or exists (
        select 1 from public.messages r
        where r.id = m.reply_to and r.user_id = auth.uid()
      )
      or auth.uid() = any(m.mentions)
    );

  delete from public.room_members
  where room_id = p_room and user_id = auth.uid();

  if not exists (select 1 from public.room_members where room_id = p_room) then
    delete from public.rooms where id = p_room;
  end if;
end;
$$;

-- 结束聊天（仅创建者）：删除房间，成员与消息级联删除
create or replace function public.end_room(p_room uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  delete from public.rooms where id = p_room and owner_id = auth.uid();
  if not found then
    raise exception 'NOT_OWNER';
  end if;
end;
$$;

-- 已读回执：更新当前成员的最后读到时间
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

revoke all on function public.is_room_member(uuid) from public;
revoke all on function public.create_room(int, text) from public;
revoke all on function public.join_room(text, text) from public;
revoke all on function public.leave_room(uuid) from public;
revoke all on function public.end_room(uuid) from public;
revoke all on function public.mark_read(uuid) from public;

grant execute on function public.is_room_member(uuid) to authenticated;
grant execute on function public.create_room(int, text) to authenticated;
grant execute on function public.join_room(text, text) to authenticated;
grant execute on function public.leave_room(uuid) to authenticated;
grant execute on function public.end_room(uuid) to authenticated;
grant execute on function public.mark_read(uuid) to authenticated;

-- 开启消息实时推送（publication 不存在时自动创建）
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    execute 'create publication supabase_realtime';
  end if;

  begin
    alter publication supabase_realtime add table public.messages;
  exception
    when duplicate_object then null;
  end;

  begin
    alter publication supabase_realtime add table public.room_members;
  exception
    when duplicate_object then null;
  end;
end;
$$;
