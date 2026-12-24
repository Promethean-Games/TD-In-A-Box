begin;

-- This table records the director's publication choice, not a broadcast or
-- another copy of the event. In particular it never reserves a channel.
create table public.tdtv_event_schedule (
  tournament_id text primary key,
  owner_id uuid not null,
  scheduled_start_at timestamptz not null,
  visibility text not null check (visibility in ('PUBLIC', 'CANCELLED')),
  updated_at timestamptz not null default now()
);
alter table public.tdtv_event_schedule enable row level security;
revoke all on public.tdtv_event_schedule from public, anon, authenticated;

create function public.set_tdtv_event_schedule(p_tournament_id text, p_scheduled_start_at timestamptz, p_public boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.tournaments%rowtype;
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active director with TDTV entitlement is required.';
  end if;
  if p_tournament_id is null or p_public is null or p_scheduled_start_at is null
    or not isfinite(p_scheduled_start_at) then raise exception 'Invalid event schedule.'; end if;
  select * into t from public.tournaments
    where id::text = p_tournament_id and owner_id = auth.uid() for update;
  if not found or t.sync_deleted_at is not null or t.is_template then
    raise exception 'Event not found for the signed-in director.';
  end if;
  if p_public and (t.status::text = 'COMPLETED' or t.sync_snapshot is null) then
    raise exception 'Only an available event can be scheduled.';
  end if;
  if p_public and exists (select 1 from public.tdtv_director_moderation
    where director_id = auth.uid() and revoked) then
    raise exception 'Broadcasting is restricted by platform moderation.';
  end if;
  if p_public and exists (select 1 from public.tdtv_broadcasts
    where owner_id = auth.uid() and tournament_id = p_tournament_id and status in ('LIVE', 'ENDED')) then
    raise exception 'An active or ended broadcast cannot be rescheduled.';
  end if;
  insert into public.tdtv_event_schedule (tournament_id, owner_id, scheduled_start_at, visibility)
  values (p_tournament_id, auth.uid(), p_scheduled_start_at, case when p_public then 'PUBLIC' else 'CANCELLED' end)
  on conflict (tournament_id) do update set scheduled_start_at = excluded.scheduled_start_at,
    visibility = excluded.visibility, updated_at = clock_timestamp()
    where tdtv_event_schedule.owner_id = auth.uid();
end;
$$;

create function public.get_my_tdtv_event_schedule(p_tournament_id text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('scheduledStart', scheduled_start_at, 'public', visibility = 'PUBLIC')
  from public.tdtv_event_schedule where tournament_id = p_tournament_id and owner_id = auth.uid()
    and public.can_manage_tdtv_broadcasts();
$$;

create function public.get_tdtv_event_schedule()
returns table (tournament_id text, event_type text, title text, scheduled_start_at timestamptz,
  venue text, location text, game_type text, players jsonb, channel_id text, broadcast_id uuid, status text)
language sql stable security definer set search_path = public, auth, pg_temp as $$
  select t.id::text, t.event_type,
    case when t.event_type = 'STANDALONE_MATCH'
      then public.standalone_public_data(m.details, m.score, m.status)->>'title'
      else left(t.sync_snapshot->>'name', 120) end,
    case when t.event_type = 'STANDALONE_MATCH' then (m.details->>'scheduledStart')::timestamptz
      else s.scheduled_start_at end as starts,
    case when t.event_type = 'STANDALONE_MATCH' then m.details->>'venue'
      else left(coalesce(t.sync_snapshot->>'venueName', ''), 100) end,
    case when t.event_type = 'STANDALONE_MATCH'
      then concat_ws(', ', nullif(btrim(m.details->>'city'), ''), nullif(btrim(m.details->>'state'), ''))
      else concat_ws(', ', nullif(btrim(left(t.sync_snapshot->>'city', 100)), ''),
        nullif(btrim(left(t.sync_snapshot->>'state', 100)), '')) end,
    case when t.event_type = 'STANDALONE_MATCH' then m.details->>'gameType'
      else left(coalesce(t.sync_snapshot->>'gameFormat', ''), 80) end,
    case when t.event_type = 'STANDALONE_MATCH' then jsonb_build_array(
      jsonb_build_object('name', m.details->'players'->0->>'name', 'raceTo', m.details->'players'->0->'raceTo'),
      jsonb_build_object('name', m.details->'players'->1->>'name', 'raceTo', m.details->'players'->1->'raceTo'))
      else null end,
    case when b.status = 'LIVE' and d.status = 'LIVE' and d.heartbeat_at > now() - interval '90 seconds' then d.channel_id end,
    case when b.status = 'LIVE' and d.status = 'LIVE' and d.heartbeat_at > now() - interval '90 seconds' then d.broadcast_id end,
    case when b.status = 'LIVE' and d.status = 'LIVE' and d.heartbeat_at > now() - interval '90 seconds' then 'LIVE'
      else 'SCHEDULED' end
  from public.tdtv_event_schedule s
  join public.tournaments t on t.id::text = s.tournament_id and t.owner_id = s.owner_id
  join public.profiles p on p.id = s.owner_id
  join auth.users u on u.id = s.owner_id
  left join public.standalone_matches m on m.tournament_id = t.id and m.owner_id = t.owner_id
  left join public.tdtv_broadcasts b on b.tournament_id = s.tournament_id and b.owner_id = s.owner_id
  left join public.tdtv_broadcast_directory d on d.broadcast_id = b.broadcast_id and d.relay_session_id = b.relay_session_id
  where s.visibility = 'PUBLIC' and t.sync_deleted_at is null and not t.is_template
    and t.sync_snapshot is not null and p.status = 'ACTIVE'
    and (u.banned_until is null or u.banned_until <= now())
    and ((p.role in ('TD', 'VENUE_ADMIN') and p.tier in ('PRO_PLUS', 'VENUE'))
      or (p.role = 'PLATFORM_ADMIN' and p.verified and lower(p.email) = 'info@promethean-games.com'
        and lower(u.email) = lower(p.email) and u.email_confirmed_at is not null
        and exists (select 1 from public.platform_admin_config pac
          where pac.is_active and lower(pac.admin_email) = lower(p.email))))
    and not exists (select 1 from public.tdtv_director_moderation dm where dm.director_id = s.owner_id and dm.revoked)
    and not exists (select 1 from public.tdtv_channel_moderation cm where cm.channel_id = b.channel_id)
    and (b.broadcast_id is null or b.status not in ('ENDED', 'CANCELLED'))
    and (t.status::text <> 'COMPLETED' or (t.event_type = 'STANDALONE_MATCH' and b.status = 'LIVE' and d.status = 'LIVE'))
    and (t.event_type <> 'STANDALONE_MATCH' or m.tournament_id is not null)
    -- Unstarted schedules expire after 24 hours; active broadcasts never expire here.
    and ((b.status = 'LIVE' and d.status = 'LIVE' and d.heartbeat_at > now() - interval '90 seconds')
      or (case when t.event_type = 'STANDALONE_MATCH' then (m.details->>'scheduledStart')::timestamptz
        else s.scheduled_start_at end) > now() - interval '24 hours')
  order by starts, t.id::text;
$$;

-- Keep the existing directory untouched; associate only explicitly public
-- scheduled events with their active broadcast for deterministic merging.
create function public.get_tdtv_directory_with_event_ids()
returns table (
  broadcast_id uuid, channel_id text, channel_number text, title text, venue_name text,
  format text, time_zone text, public_info jsonb, scheduled_start_at timestamptz,
  scheduled_end_at timestamptz, status text, started_at timestamptz, ended_at timestamptz,
  heartbeat_at timestamptz, updated_at timestamptz, relay_session_id uuid, camera_available boolean,
  tournament_id text
)
language sql stable security definer set search_path = public, pg_temp as $$
  select d.broadcast_id, d.channel_id, d.channel_number, d.title, d.venue_name, d.format, d.time_zone,
    d.public_info, d.scheduled_start_at, d.scheduled_end_at, d.status, d.started_at, d.ended_at,
    d.heartbeat_at, d.updated_at, d.relay_session_id, d.camera_available, s.tournament_id
  from public.get_tdtv_broadcast_directory() d
  left join public.get_tdtv_event_schedule() s on s.broadcast_id = d.broadcast_id;
$$;
revoke all on function public.set_tdtv_event_schedule(text, timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.get_my_tdtv_event_schedule(text) from public, anon, authenticated;
revoke all on function public.get_tdtv_event_schedule() from public, anon, authenticated;
revoke all on function public.get_tdtv_directory_with_event_ids() from public, anon, authenticated;
grant execute on function public.set_tdtv_event_schedule(text, timestamptz, boolean) to authenticated;
grant execute on function public.get_my_tdtv_event_schedule(text) to authenticated;
grant execute on function public.get_tdtv_event_schedule() to anon, authenticated;
grant execute on function public.get_tdtv_directory_with_event_ids() to anon, authenticated;
commit;
