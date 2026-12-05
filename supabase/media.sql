-- 媒体消息：图片 / 文件 / 视频链接，阅后即焚
-- 可在 SQL Editor 重复执行

-- 1. 允许的消息类型
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('text', 'screenshot', 'image', 'file', 'link', 'image_keep', 'file_keep', 'link_keep'));

-- 2. 媒体内容存放在私有表，客户端无任何权限，只能通过 RPC 一次性取出
create table if not exists public.media_blobs (
  message_id uuid primary key references public.messages (id) on delete cascade,
  room_id uuid not null references public.rooms (id) on delete cascade,
  mime text not null,
  file_name text not null,
  byte_size int not null check (byte_size > 0 and byte_size <= 26214400),
  data bytea not null,
  created_at timestamptz not null default now()
);

-- 已存在的表需要放宽大小限制（25MB）
alter table public.media_blobs drop constraint if exists media_blobs_byte_size_check;
alter table public.media_blobs add constraint media_blobs_byte_size_check
  check (byte_size > 0 and byte_size <= 26214400);

alter table public.media_blobs enable row level security;
revoke all on public.media_blobs from anon, authenticated;

-- 3. 客户端只能直接插入文本/截屏提示，媒体与链接必须走 RPC
drop policy if exists "messages_insert_member" on public.messages;
create policy "messages_insert_member" on public.messages
  for insert with check (
    public.is_room_member(room_id)
    and auth.uid() = user_id
    and kind in ('text', 'screenshot')
  );

-- 4. 发送图片 / 文件（base64，最大 25MB）
create or replace function public.send_media(
  p_room uuid,
  p_kind text,
  p_file_name text,
  p_mime text,
  p_data_base64 text,
  p_reply_to uuid default null,
  p_mentions uuid[] default '{}'
)
returns public.messages
language plpgsql
security definer
set search_path = public
set statement_timeout = '180s'
as $$
declare
  v_msg public.messages;
  v_data bytea;
  v_size int;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if p_kind not in ('image', 'file', 'image_keep', 'file_keep') then
    raise exception 'INVALID_KIND';
  end if;
  if not public.is_room_member(p_room) then
    raise exception 'NOT_MEMBER';
  end if;
  if p_reply_to is not null and not exists (
    select 1 from public.messages where id = p_reply_to and room_id = p_room
  ) then
    raise exception 'INVALID_REPLY';
  end if;

  v_data := decode(p_data_base64, 'base64');
  v_size := octet_length(v_data);
  if v_size = 0 then
    raise exception 'EMPTY_FILE';
  end if;
  if v_size > 26214400 then
    raise exception 'FILE_TOO_LARGE';
  end if;

  insert into public.messages (room_id, user_id, content, kind, reply_to, mentions)
  values (
    p_room,
    auth.uid(),
    coalesce(nullif(trim(p_file_name), ''), '文件'),
    p_kind,
    p_reply_to,
    coalesce(p_mentions, '{}')
  )
  returning * into v_msg;

  insert into public.media_blobs (message_id, room_id, mime, file_name, byte_size, data)
  values (
    v_msg.id,
    p_room,
    coalesce(nullif(trim(p_mime), ''), 'application/octet-stream'),
    v_msg.content,
    v_size,
    v_data
  );

  return v_msg;
end;
$$;

-- 5. 发送视频链接
create or replace function public.send_link(
  p_room uuid,
  p_url text,
  p_reply_to uuid default null,
  p_mentions uuid[] default '{}'
)
returns public.messages
language plpgsql
security definer
set search_path = public
as $$
declare
  v_msg public.messages;
  v_url text := trim(coalesce(p_url, ''));
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if not public.is_room_member(p_room) then
    raise exception 'NOT_MEMBER';
  end if;
  if v_url !~* '^https?://' or length(v_url) > 2000 then
    raise exception 'INVALID_URL';
  end if;
  if p_reply_to is not null and not exists (
    select 1 from public.messages where id = p_reply_to and room_id = p_room
  ) then
    raise exception 'INVALID_REPLY';
  end if;

  insert into public.messages (room_id, user_id, content, kind, reply_to, mentions)
  values (p_room, auth.uid(), v_url, 'link', p_reply_to, coalesce(p_mentions, '{}'))
  returning * into v_msg;

  return v_msg;
end;
$$;

-- 5.1 发送长期有效的链接
create or replace function public.send_persistent_link(
  p_room uuid,
  p_url text,
  p_reply_to uuid default null,
  p_mentions uuid[] default '{}'
)
returns public.messages
language plpgsql
security definer
set search_path = public
as $$
declare
  v_msg public.messages;
  v_url text := trim(coalesce(p_url, ''));
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if not public.is_room_member(p_room) then
    raise exception 'NOT_MEMBER';
  end if;
  if v_url !~* '^https?://' or length(v_url) > 2000 then
    raise exception 'INVALID_URL';
  end if;
  if p_reply_to is not null and not exists (
    select 1 from public.messages where id = p_reply_to and room_id = p_room
  ) then
    raise exception 'INVALID_REPLY';
  end if;

  insert into public.messages (room_id, user_id, content, kind, reply_to, mentions)
  values (p_room, auth.uid(), v_url, 'link_keep', p_reply_to, coalesce(p_mentions, '{}'))
  returning * into v_msg;

  return v_msg;
end;
$$;

-- 5.2 读取长期有效的图片/文件（不删除，可重复查看）
create or replace function public.fetch_media(p_message uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '180s'
as $$
declare
  v_msg public.messages;
  v_blob public.media_blobs;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  select * into v_msg from public.messages where id = p_message;
  if v_msg.id is null then
    raise exception 'MESSAGE_GONE';
  end if;
  if not public.is_room_member(v_msg.room_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if v_msg.kind not in ('image_keep', 'file_keep') then
    raise exception 'NOT_PERSISTENT';
  end if;

  select * into v_blob from public.media_blobs where message_id = p_message;
  if v_blob.message_id is null then
    raise exception 'MESSAGE_GONE';
  end if;

  return jsonb_build_object(
    'kind', v_msg.kind,
    'mime', v_blob.mime,
    'file_name', v_blob.file_name,
    'size', v_blob.byte_size,
    'data', encode(v_blob.data, 'base64')
  );
end;
$$;

-- 6. 打开即销毁：取出内容并删除消息（媒体文件随消息级联删除）
create or replace function public.consume_message(p_message uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '180s'
as $$
declare
  v_msg public.messages;
  v_blob public.media_blobs;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  select * into v_msg from public.messages where id = p_message for update;
  if v_msg.id is null then
    raise exception 'MESSAGE_GONE';
  end if;
  if not public.is_room_member(v_msg.room_id) then
    raise exception 'NOT_MEMBER';
  end if;

  if v_msg.kind = 'link' then
    delete from public.messages where id = p_message;
    return jsonb_build_object('kind', 'link', 'url', v_msg.content);
  end if;

  if v_msg.kind in ('image', 'file') then
    select * into v_blob from public.media_blobs where message_id = p_message;
    if v_blob.message_id is null then
      raise exception 'MESSAGE_GONE';
    end if;
    delete from public.messages where id = p_message;
    return jsonb_build_object(
      'kind', v_msg.kind,
      'mime', v_blob.mime,
      'file_name', v_blob.file_name,
      'size', v_blob.byte_size,
      'data', encode(v_blob.data, 'base64')
    );
  end if;

  raise exception 'NOT_CONSUMABLE';
end;
$$;

revoke all on function public.send_media(uuid, text, text, text, text, uuid, uuid[]) from public;
revoke all on function public.send_link(uuid, text, uuid, uuid[]) from public;
revoke all on function public.send_persistent_link(uuid, text, uuid, uuid[]) from public;
revoke all on function public.fetch_media(uuid) from public;
revoke all on function public.consume_message(uuid) from public;

grant execute on function public.send_media(uuid, text, text, text, text, uuid, uuid[]) to authenticated;
grant execute on function public.send_link(uuid, text, uuid, uuid[]) to authenticated;
grant execute on function public.send_persistent_link(uuid, text, uuid, uuid[]) to authenticated;
grant execute on function public.fetch_media(uuid) to authenticated;
grant execute on function public.consume_message(uuid) to authenticated;
