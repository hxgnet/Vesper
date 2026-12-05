-- 退出登录满 1 小时后，销毁该用户参与的所有聊天（其他成员一并移出）
-- 可在 SQL Editor 重复执行

create table if not exists public.user_presence (
  user_id uuid primary key references auth.users (id) on delete cascade,
  signed_out_at timestamptz
);

alter table public.user_presence enable row level security;
revoke all on public.user_presence from anon, authenticated;

create or replace function public.mark_signed_in()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  insert into public.user_presence (user_id, signed_out_at)
  values (auth.uid(), null)
  on conflict (user_id) do update set signed_out_at = null;
end;
$$;

create or replace function public.mark_signed_out()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  insert into public.user_presence (user_id, signed_out_at)
  values (auth.uid(), now())
  on conflict (user_id) do update set signed_out_at = now();
end;
$$;

-- 删除包含"已退出登录超过 1 小时"成员的房间；消息、成员、媒体级联删除
create or replace function public.purge_logged_out_rooms()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  with doomed as (
    select distinct r.id
    from public.rooms r
    join public.room_members m on m.room_id = r.id
    join public.user_presence p on p.user_id = m.user_id
    where p.signed_out_at is not null
      and p.signed_out_at < now() - interval '1 hour'
  )
  delete from public.rooms
  where id in (select id from doomed);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.mark_signed_in() from public;
revoke all on function public.mark_signed_out() from public;
revoke all on function public.purge_logged_out_rooms() from public;

grant execute on function public.mark_signed_in() to authenticated;
grant execute on function public.mark_signed_out() to authenticated;

-- 每分钟清理一次（最多延迟约 1 分钟）
create extension if not exists pg_cron;

select cron.unschedule('vesper-purge-logged-out-rooms')
where exists (
  select 1 from cron.job where jobname = 'vesper-purge-logged-out-rooms'
);

select cron.schedule(
  'vesper-purge-logged-out-rooms',
  '* * * * *',
  $$select public.purge_logged_out_rooms();$$
);
