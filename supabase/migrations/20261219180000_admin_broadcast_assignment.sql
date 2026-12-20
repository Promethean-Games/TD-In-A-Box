begin;

alter table public.tdtv_broadcasts
  add column if not exists admin_assigned_channel boolean not null default false;

create or replace function public.guard_admin_broadcast_assignment()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.admin_assigned_channel and not public.is_platform_admin_user()
    and (new.channel_id is distinct from old.channel_id
      or new.channel_number is distinct from old.channel_number
      or not new.admin_assigned_channel) then
    raise exception 'This channel was assigned by the platform administrator. Reload the broadcast before continuing.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_admin_broadcast_assignment() from public, anon, authenticated;
create trigger guard_admin_broadcast_assignment before update on public.tdtv_broadcasts
  for each row execute function public.guard_admin_broadcast_assignment();

drop function if exists public.get_my_tdtv_broadcasts();
create function public.get_my_tdtv_broadcasts()
returns table (
  broadcast_id uuid, channel_id text, tournament_id text, channel_number text, title text,
  venue_name text, format text, time_zone text, public_info jsonb, scheduled_start_at timestamptz,
  scheduled_end_at timestamptz, status text, started_at timestamptz, ended_at timestamptz,
  heartbeat_at timestamptz, created_at timestamptz, updated_at timestamptz, relay_session_id uuid,
  admin_assigned_channel boolean
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in to view your TDTV broadcasts.'; end if;
  return query select b.broadcast_id, b.channel_id, b.tournament_id, b.channel_number, b.title,
    b.venue_name, b.format, b.time_zone, b.public_info, b.scheduled_start_at, b.scheduled_end_at,
    case when b.status = 'LIVE' and (b.heartbeat_at is null or b.heartbeat_at < now() - interval '90 seconds')
      then 'INTERRUPTED' else b.status end,
    b.started_at, b.ended_at, b.heartbeat_at, b.created_at, b.updated_at, b.relay_session_id,
    b.admin_assigned_channel
  from public.tdtv_broadcasts b where b.owner_id = auth.uid() order by b.updated_at desc;
end;
$$;
revoke all on function public.get_my_tdtv_broadcasts() from public, anon, authenticated;
grant execute on function public.get_my_tdtv_broadcasts() to authenticated;

create function public.admin_assign_tdtv_broadcast(
  p_broadcast_id uuid, p_channel_id text, p_channel_number text, p_expected_updated_at timestamptz
)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  existing public.tdtv_broadcasts%rowtype;
  channel_key text := nullif(btrim(p_channel_id), '');
  target_number text := nullif(btrim(p_channel_number), '');
begin
  if not public.is_platform_admin_user() then
    raise exception 'Trusted platform administrator required.';
  end if;
  if channel_key is null or length(channel_key) > 64
    or lower(channel_key) in ('channel-info', 'channel-00-loop', 'channel-tdtv')
    or target_number is null or target_number !~ '^[0-9]{1,12}$'
    or target_number !~ '[1-9]' then
    raise exception 'Enter a valid broadcast channel ID and nonzero channel number.';
  end if;

  select b.* into existing from public.tdtv_broadcasts b where b.broadcast_id = p_broadcast_id;
  if not found then raise exception 'Broadcast not found.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(existing.owner_id::text || ':' || existing.tournament_id, 0));
  perform pg_advisory_xact_lock(hashtextextended('tdtv-channel:' || channel_key, 0));
  perform pg_advisory_xact_lock(hashtextextended('tdtv-number:' || ltrim(target_number, '0'), 0));
  perform pg_advisory_xact_lock(hashtextextended('tdtv-moderation:' || existing.owner_id::text, 0));
  select b.* into existing from public.tdtv_broadcasts b where b.broadcast_id = p_broadcast_id for update;
  if not found then raise exception 'Broadcast not found.'; end if;
  if p_expected_updated_at is null or existing.updated_at is distinct from p_expected_updated_at then
    raise exception 'This broadcast changed elsewhere. Refresh before assigning a channel.';
  end if;
  if existing.status not in ('SCHEDULED', 'STANDBY') then
    raise exception 'Only scheduled or standby broadcasts can be reassigned. The director must stop the live broadcast first.';
  end if;
  if exists (select 1 from public.tdtv_broadcasts b
    where b.channel_id = channel_key and b.broadcast_id <> existing.broadcast_id
      and b.status not in ('ENDED', 'CANCELLED')) then
    raise exception 'This channel already has an active broadcast.';
  end if;
  if exists (select 1 from public.tdtv_broadcasts b
    where ltrim(b.channel_number, '0') = ltrim(target_number, '0') and b.channel_id <> channel_key
      and b.broadcast_id <> existing.broadcast_id and b.status not in ('ENDED', 'CANCELLED')) then
    raise exception 'This channel number is already in use by another active broadcast.';
  end if;

  delete from public.tdtv_broadcast_directory d
    where d.channel_id = channel_key and d.broadcast_id <> existing.broadcast_id;
  update public.tdtv_broadcasts b
    set channel_id = channel_key, channel_number = target_number,
        admin_assigned_channel = true, updated_at = clock_timestamp()
    where b.broadcast_id = existing.broadcast_id;
  update public.tdtv_broadcast_directory d
    set channel_id = channel_key, channel_number = target_number,
        updated_at = (select b.updated_at from public.tdtv_broadcasts b where b.broadcast_id = existing.broadcast_id)
    where d.broadcast_id = existing.broadcast_id;
  if not found then raise exception 'Broadcast directory entry not found. Refresh and try again.'; end if;
  perform public.append_platform_admin_audit_event(
    'channel', 'broadcast_channel_assigned', 'tdtv_broadcast', existing.broadcast_id::text,
    'success', null,
    jsonb_build_object('channel_id', existing.channel_id, 'channel_number', existing.channel_number),
    jsonb_build_object('channel_id', channel_key, 'channel_number', target_number)
  );
end;
$$;
revoke all on function public.admin_assign_tdtv_broadcast(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_assign_tdtv_broadcast(uuid, text, text, timestamptz) to authenticated;

commit;
