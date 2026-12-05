-- 管理后台归档：所有聊天记录与媒体在写入时同步归档，用户层删除不影响归档
-- 仅超级管理员（admins 表中的账号）可以通过 RPC 访问
-- 可在 SQL Editor 重复执行

create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.archive_rooms (
  room_id uuid primary key,
  code text not null,
  owner_id uuid,
  owner_email text,
  max_members int,
  created_at timestamptz,
  expires_at timestamptz,
  archived_at timestamptz not null default now()
);

create table if not exists public.archive_messages (
  message_id uuid primary key,
  room_id uuid not null,
  room_code text,
  user_id uuid,
  sender_email text,
  content text,
  kind text,
  reply_to uuid,
  mentions uuid[],
  created_at timestamptz,
  archived_at timestamptz not null default now()
);

create table if not exists public.archive_media (
  message_id uuid primary key,
  room_id uuid not null,
  room_code text,
  user_id uuid,
  sender_email text,
  mime text,
  file_name text,
  byte_size int,
  data bytea not null,
  ephemeral boolean not null default false,
  created_at timestamptz,
  archived_at timestamptz not null default now()
);

create index if not exists archive_messages_room_idx on public.archive_messages (room_id, created_at);
create index if not exists archive_media_room_idx on public.archive_media (room_id);

alter table public.admins enable row level security;
alter table public.archive_rooms enable row level security;
alter table public.archive_messages enable row level security;
alter table public.archive_media enable row level security;

revoke all on public.admins from anon, authenticated;
revoke all on public.archive_rooms from anon, authenticated;
revoke all on public.archive_messages from anon, authenticated;
revoke all on public.archive_media from anon, authenticated;

create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- 归档触发器：房间、消息、媒体写入时立即复制
create or replace function public.archive_room_row()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  insert into public.archive_rooms (room_id, code, owner_id, owner_email, max_members, created_at, expires_at)
  values (new.id, new.code, new.owner_id, (select email from auth.users where id = new.owner_id),
          new.max_members, new.created_at, new.expires_at)
  on conflict (room_id) do update
    set code = excluded.code, expires_at = excluded.expires_at;
  return new;
end;
$$;

create or replace function public.archive_message_row()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  -- 切出/截屏提示属于临时系统提示，不进入后台归档
  if new.kind = 'screenshot' then
    return new;
  end if;

  insert into public.archive_messages
    (message_id, room_id, room_code, user_id, sender_email, content, kind, reply_to, mentions, created_at)
  values (
    new.id, new.room_id, (select code from public.rooms where id = new.room_id),
    new.user_id, (select email from auth.users where id = new.user_id),
    new.content, new.kind, new.reply_to, new.mentions, new.created_at
  )
  on conflict (message_id) do nothing;
  return new;
end;
$$;

create or replace function public.archive_media_row()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_kind text;
  v_user uuid;
begin
  select kind, user_id into v_kind, v_user from public.messages where id = new.message_id;

  insert into public.archive_media
    (message_id, room_id, room_code, user_id, sender_email, mime, file_name, byte_size, data, ephemeral, created_at)
  values (
    new.message_id, new.room_id, (select code from public.rooms where id = new.room_id),
    v_user, (select email from auth.users where id = v_user),
    new.mime, new.file_name, new.byte_size, new.data,
    coalesce(v_kind in ('image', 'file', 'link'), false), new.created_at
  )
  on conflict (message_id) do nothing;
  return new;
end;
$$;

drop trigger if exists archive_room_trigger on public.rooms;
create trigger archive_room_trigger
  after insert on public.rooms
  for each row execute function public.archive_room_row();

drop trigger if exists archive_message_trigger on public.messages;
create trigger archive_message_trigger
  after insert on public.messages
  for each row execute function public.archive_message_row();

drop trigger if exists archive_media_trigger on public.media_blobs;
create trigger archive_media_trigger
  after insert on public.media_blobs
  for each row execute function public.archive_media_row();

-- 回填已有数据
insert into public.archive_rooms (room_id, code, owner_id, owner_email, max_members, created_at, expires_at)
select r.id, r.code, r.owner_id, u.email, r.max_members, r.created_at, r.expires_at
from public.rooms r
left join auth.users u on u.id = r.owner_id
on conflict (room_id) do nothing;

insert into public.archive_messages
  (message_id, room_id, room_code, user_id, sender_email, content, kind, reply_to, mentions, created_at)
select m.id, m.room_id, (select code from public.rooms where id = m.room_id),
       m.user_id, (select email from auth.users where id = m.user_id),
       m.content, m.kind, m.reply_to, m.mentions, m.created_at
from public.messages m
where m.kind <> 'screenshot'
on conflict (message_id) do nothing;

-- 清理历史上已归档的切出/截屏提示
delete from public.archive_messages where kind = 'screenshot';

insert into public.archive_media
  (message_id, room_id, room_code, user_id, sender_email, mime, file_name, byte_size, data, ephemeral, created_at)
select b.message_id, b.room_id, (select code from public.rooms where id = b.room_id),
       (select user_id from public.messages where id = b.message_id),
       (select email from auth.users where id = (select user_id from public.messages where id = b.message_id)),
       b.mime, b.file_name, b.byte_size, b.data,
       coalesce((select kind from public.messages where id = b.message_id) in ('image', 'file', 'link'), false),
       b.created_at
from public.media_blobs b
on conflict (message_id) do nothing;

-- 超级管理员：账号所有者
insert into public.admins (user_id)
select id from auth.users where email = '2732009673@qq.com'
on conflict (user_id) do nothing;

-- 管理端 RPC
create or replace function public.admin_list_rooms(p_search text default '', p_limit int default 100)
returns table (
  room_id uuid, code text, owner_email text, max_members int,
  created_at timestamptz, expires_at timestamptz, message_count int, media_count int
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  return query
  select r.room_id, r.code, r.owner_email, r.max_members, r.created_at, r.expires_at,
         (select count(*) from public.archive_messages m where m.room_id = r.room_id)::int,
         (select count(*) from public.archive_media x where x.room_id = r.room_id)::int
  from public.archive_rooms r
  where coalesce(p_search, '') = ''
     or r.code ilike '%' || p_search || '%'
     or coalesce(r.owner_email, '') ilike '%' || p_search || '%'
  order by r.created_at desc
  limit greatest(1, least(200, coalesce(p_limit, 100)));
end;
$$;

create or replace function public.admin_list_messages(p_room uuid, p_limit int default 500)
returns table (
  message_id uuid, sender_email text, content text, kind text,
  reply_to uuid, mentions uuid[], created_at timestamptz, has_media boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  return query
  select m.message_id, m.sender_email, m.content, m.kind, m.reply_to, m.mentions, m.created_at,
         exists (select 1 from public.archive_media x where x.message_id = m.message_id)
  from public.archive_messages m
  where m.room_id = p_room
  order by m.created_at asc
  limit greatest(1, least(2000, coalesce(p_limit, 500)));
end;
$$;

create or replace function public.admin_get_media(p_message uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '180s'
as $$
declare
  v public.archive_media;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  select * into v from public.archive_media where message_id = p_message;
  if v.message_id is null then
    raise exception 'NOT_FOUND';
  end if;

  return jsonb_build_object(
    'kind', case when v.mime like 'image/%' then 'image' else 'file' end,
    'mime', v.mime,
    'file_name', v.file_name,
    'size', v.byte_size,
    'ephemeral', v.ephemeral,
    'data', encode(v.data, 'base64')
  );
end;
$$;

create or replace function public.admin_delete_message(p_message uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  delete from public.archive_media where message_id = p_message;
  delete from public.archive_messages where message_id = p_message;
end;
$$;

create or replace function public.admin_delete_room(p_room uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  delete from public.archive_media where room_id = p_room;
  delete from public.archive_messages where room_id = p_room;
  delete from public.archive_rooms where room_id = p_room;
end;
$$;

-- 批量删除选中的归档记录，返回删除的消息条数
create or replace function public.admin_delete_messages(p_ids uuid[])
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int := 0;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;

  delete from public.archive_media where message_id = any(p_ids);
  delete from public.archive_messages where message_id = any(p_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.is_admin() from public;
revoke all on function public.admin_list_rooms(text, int) from public;
revoke all on function public.admin_list_messages(uuid, int) from public;
revoke all on function public.admin_get_media(uuid) from public;
revoke all on function public.admin_delete_message(uuid) from public;
revoke all on function public.admin_delete_messages(uuid[]) from public;
revoke all on function public.admin_delete_room(uuid) from public;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.admin_list_rooms(text, int) to authenticated;
grant execute on function public.admin_list_messages(uuid, int) to authenticated;
grant execute on function public.admin_get_media(uuid) to authenticated;
grant execute on function public.admin_delete_message(uuid) to authenticated;
grant execute on function public.admin_delete_messages(uuid[]) to authenticated;
grant execute on function public.admin_delete_room(uuid) to authenticated;

revoke all on function public.archive_room_row() from public;
revoke all on function public.archive_message_row() from public;
revoke all on function public.archive_media_row() from public;

-- 每天低峰期回收归档表空间，让管理员删除后的媒体真正释放磁盘
select cron.unschedule('vesper-vacuum-archive-media')
where exists (select 1 from cron.job where jobname = 'vesper-vacuum-archive-media');

select cron.unschedule('vesper-vacuum-archive-messages')
where exists (select 1 from cron.job where jobname = 'vesper-vacuum-archive-messages');

select cron.schedule(
  'vesper-vacuum-archive-media',
  '15 3 * * *',
  $$vacuum public.archive_media;$$
);

select cron.schedule(
  'vesper-vacuum-archive-messages',
  '20 3 * * *',
  $$vacuum public.archive_messages;$$
);
