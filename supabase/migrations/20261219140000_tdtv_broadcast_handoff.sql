alter table public.tdtv_broadcasts
  add column if not exists relay_session_id uuid not null default gen_random_uuid();
alter table public.tdtv_broadcast_directory
  add column if not exists relay_session_id uuid not null default gen_random_uuid();
update public.tdtv_broadcast_directory d set relay_session_id = b.relay_session_id
from public.tdtv_broadcasts b where b.broadcast_id = d.broadcast_id;

drop function if exists public.get_tdtv_broadcast_directory();
create function public.get_tdtv_broadcast_directory()
returns table (
  broadcast_id uuid, channel_id text, channel_number text, title text, venue_name text,
  format text, time_zone text, public_info jsonb, scheduled_start_at timestamptz,
  scheduled_end_at timestamptz, status text, started_at timestamptz, ended_at timestamptz,
  heartbeat_at timestamptz, updated_at timestamptz, relay_session_id uuid
)
language sql stable security definer set search_path = public, pg_temp as $$
  select d.broadcast_id, d.channel_id, d.channel_number, d.title, d.venue_name, d.format, d.time_zone,
    d.public_info, d.scheduled_start_at, d.scheduled_end_at,
    case when d.status = 'LIVE' and (d.heartbeat_at is null or d.heartbeat_at < now() - interval '90 seconds')
      then 'INTERRUPTED' else d.status end,
    d.started_at, d.ended_at, d.heartbeat_at, d.updated_at, d.relay_session_id
  from public.tdtv_broadcast_directory d order by d.scheduled_start_at, d.channel_id;
$$;

drop function if exists public.get_my_tdtv_broadcasts();
create function public.get_my_tdtv_broadcasts()
returns table (
  broadcast_id uuid, channel_id text, tournament_id text, channel_number text, title text,
  venue_name text, format text, time_zone text, public_info jsonb, scheduled_start_at timestamptz,
  scheduled_end_at timestamptz, status text, started_at timestamptz, ended_at timestamptz,
  heartbeat_at timestamptz, created_at timestamptz, updated_at timestamptz, relay_session_id uuid
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in to view your TDTV broadcasts.'; end if;
  return query select b.broadcast_id, b.channel_id, b.tournament_id, b.channel_number, b.title,
    b.venue_name, b.format, b.time_zone, b.public_info, b.scheduled_start_at, b.scheduled_end_at,
    case when b.status = 'LIVE' and (b.heartbeat_at is null or b.heartbeat_at < now() - interval '90 seconds')
      then 'INTERRUPTED' else b.status end,
    b.started_at, b.ended_at, b.heartbeat_at, b.created_at, b.updated_at, b.relay_session_id
  from public.tdtv_broadcasts b where b.owner_id = auth.uid() order by b.updated_at desc;
end;
$$;
revoke all on function public.get_tdtv_broadcast_directory() from public, anon, authenticated;
revoke all on function public.get_my_tdtv_broadcasts() from public, anon, authenticated;
grant execute on function public.get_tdtv_broadcast_directory() to anon, authenticated;
grant execute on function public.get_my_tdtv_broadcasts() to authenticated;

-- A failed launch rolls back both the replacement and the previous broadcast.
create or replace function public.go_live_tdtv_broadcast(p_payload jsonb)
returns setof public.tdtv_broadcasts
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  channel_key text := nullif(btrim(p_payload ->> 'channel_id'), '');
  tournament_key text := nullif(btrim(p_payload ->> 'tournament_id'), '');
  existing public.tdtv_broadcasts%rowtype;
  occupied public.tdtv_broadcasts%rowtype;
  published record;
  started record;
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active TD or Venue Admin with the required TDTV entitlement is required.';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object'
    or channel_key is null or tournament_key is null then
    raise exception 'A valid channel and tournament are required.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || tournament_key, 0));
  perform pg_advisory_xact_lock(hashtextextended('tdtv-channel:' || channel_key, 0));
  perform pg_advisory_xact_lock(hashtextextended('tdtv-moderation:' || auth.uid()::text, 0));

  select b.* into existing from public.tdtv_broadcasts b
  where b.owner_id = auth.uid() and b.tournament_id = tournament_key
  for update;
  if existing.broadcast_id is not null and existing.channel_id <> channel_key then
    raise exception 'This tournament is already published on a different TDTV channel.';
  end if;
  if existing.status = 'ENDED' then
    raise exception 'An ended TDTV broadcast cannot be restarted. Create a new tournament publication instead.';
  end if;

  select b.* into occupied from public.tdtv_broadcasts b
  where b.channel_id = channel_key and b.status not in ('ENDED', 'CANCELLED')
  for update;
  if occupied.broadcast_id is not null and occupied.tournament_id <> tournament_key then
    if occupied.owner_id <> auth.uid() then
      raise exception 'This TDTV channel is being used by another director.';
    end if;
    update public.tdtv_broadcasts b
    set status = 'ENDED', ended_at = coalesce(b.ended_at, now()), updated_at = clock_timestamp()
    where b.broadcast_id = occupied.broadcast_id;
  elsif occupied.broadcast_id is not null and occupied.owner_id <> auth.uid() then
    raise exception 'This TDTV channel is being used by another director.';
  end if;

  if existing.broadcast_id is not null then
    p_payload := p_payload || jsonb_build_object('expected_updated_at', existing.updated_at);
  end if;
  select * into published from public.publish_tdtv_broadcast(p_payload);
  select * into started from public.update_tdtv_broadcast_status(
    published.channel_id, 'LIVE', published.updated_at
  );
  update public.tdtv_broadcasts b
  set relay_session_id = gen_random_uuid()
  where b.broadcast_id = started.broadcast_id;
  update public.tdtv_broadcast_directory d set relay_session_id = b.relay_session_id
  from public.tdtv_broadcasts b
  where d.broadcast_id = b.broadcast_id and b.broadcast_id = started.broadcast_id;
  return query select b.* from public.tdtv_broadcasts b
    where b.broadcast_id = started.broadcast_id;
end;
$$;

create or replace function public.update_tdtv_broadcast_session(
  p_broadcast_id uuid, p_relay_session_id uuid, p_channel_id text, p_status text, p_expected_updated_at timestamptz
)
returns setof public.tdtv_broadcasts
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  result record;
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active TD or Venue Admin with the required TDTV entitlement is required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tdtv-moderation:' || auth.uid()::text, 0));
  perform 1 from public.tdtv_broadcasts b
  where b.broadcast_id = p_broadcast_id and b.channel_id = btrim(p_channel_id)
    and b.relay_session_id = p_relay_session_id
    and b.owner_id = auth.uid() and b.status not in ('ENDED', 'CANCELLED')
  for update;
  if not found then
    raise exception 'This broadcast was replaced or ended. Reload before changing its status.';
  end if;
  select * into result from public.update_tdtv_broadcast_status(p_channel_id, p_status, p_expected_updated_at);
  return query select b.* from public.tdtv_broadcasts b where b.broadcast_id = result.broadcast_id;
end;
$$;

create or replace function public.heartbeat_tdtv_broadcast_session(p_broadcast_id uuid, p_relay_session_id uuid, p_channel_id text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  heartbeat_time timestamptz := now();
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active TD or Venue Admin with the required TDTV entitlement is required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tdtv-moderation:' || auth.uid()::text, 0));
  update public.tdtv_broadcasts b set heartbeat_at = heartbeat_time
  where b.broadcast_id = p_broadcast_id and b.channel_id = btrim(p_channel_id)
    and b.relay_session_id = p_relay_session_id
    and b.owner_id = auth.uid() and b.status = 'LIVE';
  if not found then
    raise exception 'This live broadcast was replaced or ended.';
  end if;
  update public.tdtv_broadcast_directory d set heartbeat_at = heartbeat_time
  where d.broadcast_id = p_broadcast_id and d.channel_id = btrim(p_channel_id);
end;
$$;

create or replace function public.authorize_tdtv_live_relay_session(p_broadcast_id uuid, p_relay_session_id uuid, p_channel_id text)
returns boolean language sql volatile security definer set search_path = public, pg_temp as $$
  select coalesce(public.can_manage_tdtv_broadcasts() and exists (
    select 1 from public.tdtv_broadcasts b
    where b.broadcast_id = p_broadcast_id and b.channel_id = p_channel_id
      and b.relay_session_id = p_relay_session_id
      and b.owner_id = auth.uid() and b.status = 'LIVE'
      and not exists (select 1 from public.tdtv_director_moderation m where m.director_id = b.owner_id and m.revoked)
      and not exists (select 1 from public.tdtv_channel_moderation m where m.channel_id = b.channel_id)
  ), false);
$$;

revoke all on function public.go_live_tdtv_broadcast(jsonb) from public, anon, authenticated;
revoke all on function public.update_tdtv_broadcast_session(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.heartbeat_tdtv_broadcast_session(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.authorize_tdtv_live_relay_session(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.go_live_tdtv_broadcast(jsonb) to authenticated;
grant execute on function public.update_tdtv_broadcast_session(uuid, uuid, text, text, timestamptz) to authenticated;
grant execute on function public.heartbeat_tdtv_broadcast_session(uuid, uuid, text) to authenticated;
grant execute on function public.authorize_tdtv_live_relay_session(uuid, uuid, text) to authenticated;

-- Channel-only host calls cannot distinguish an old feed from its replacement.
revoke execute on function public.update_tdtv_broadcast_status(text, text, timestamptz) from authenticated;
revoke execute on function public.heartbeat_tdtv_broadcast(text) from authenticated;
revoke execute on function public.authorize_tdtv_live_relay(text) from authenticated;
