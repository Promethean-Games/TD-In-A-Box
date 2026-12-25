begin;

do $migration$
declare
  existing_definition text := pg_get_functiondef('public.get_tdtv_event_schedule()'::regprocedure);
  old_check text := $old$(p.role = 'PLATFORM_ADMIN' and p.verified and lower(p.email) = 'info@promethean-games.com'
        and lower(u.email) = lower(p.email) and u.email_confirmed_at is not null
        and exists (select 1 from public.platform_admin_config pac
          where pac.is_active and lower(pac.admin_email) = lower(p.email)))$old$;
  definition text := $function$create or replace function public.get_tdtv_event_schedule()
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
    case when b.started_at is not null and b.status in ('LIVE', 'INTERRUPTED', 'STANDBY') then b.channel_id end,
    case when b.started_at is not null and b.status in ('LIVE', 'INTERRUPTED', 'STANDBY') then b.broadcast_id end,
    case when b.started_at is not null and b.status in ('LIVE', 'INTERRUPTED', 'STANDBY')
      then case when b.status = 'LIVE' and d.status = 'LIVE' and d.heartbeat_at > now() - interval '90 seconds'
        then 'LIVE' else 'INTERRUPTED' end
      else 'SCHEDULED' end
  from public.tdtv_event_schedule s
  join public.tournaments t on t.id::text = s.tournament_id and t.owner_id = s.owner_id
  join public.profiles p on p.id = s.owner_id
  join auth.users u on u.id = s.owner_id
  left join public.standalone_matches m on m.tournament_id = t.id and m.owner_id = t.owner_id
  left join public.tdtv_broadcasts b on b.tournament_id = s.tournament_id and b.owner_id = s.owner_id
  left join public.tdtv_broadcast_directory d on d.broadcast_id = b.broadcast_id and d.relay_session_id = b.relay_session_id and d.channel_id = b.channel_id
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
    and (d.status is null or d.status not in ('ENDED', 'CANCELLED'))
    and (t.status::text <> 'COMPLETED' or (t.event_type = 'STANDALONE_MATCH' and b.started_at is not null and b.status in ('LIVE', 'INTERRUPTED', 'STANDBY')))
    and (t.event_type <> 'STANDALONE_MATCH' or m.tournament_id is not null)
    and ((b.started_at is not null and b.status in ('LIVE', 'INTERRUPTED', 'STANDBY')
        and greatest(d.heartbeat_at, b.heartbeat_at, b.started_at) > now() - interval '24 hours')
      or ((b.started_at is null or b.status not in ('LIVE', 'INTERRUPTED', 'STANDBY')) and
        (case when t.event_type = 'STANDALONE_MATCH' then (m.details->>'scheduledStart')::timestamptz
        else s.scheduled_start_at end) > now() - interval '24 hours')
      )
  order by starts, t.id::text;
$$;$function$;
begin
  if strpos(existing_definition, 'public.is_platform_admin_subject(s.owner_id)') > 0 then
    definition := replace(definition, old_check, 'public.is_platform_admin_subject(s.owner_id)');
  elsif strpos(replace(existing_definition, E'\r\n', E'\n'), replace(old_check, E'\r\n', E'\n')) = 0 then
    raise exception 'Unexpected public event schedule administrator authorization';
  end if;
  execute definition;
end;
$migration$;

commit;
