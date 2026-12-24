begin;

-- Unlike the Guide, this lookup retains concluded events and does not apply
-- the Guide's 24-hour discovery cutoff. No private-event existence is exposed.
create function public.get_public_tdtv_event(p_event_id text)
returns jsonb language sql stable security definer set search_path = public, auth, pg_temp as $$
  select jsonb_build_object(
    'id', t.id::text,
    'eventType', t.event_type,
    'title', case when t.event_type = 'STANDALONE_MATCH'
      then public.standalone_public_data(m.details, m.score, m.status)->>'title'
      else left(t.sync_snapshot->>'name', 120) end,
    'scheduledStart', case when t.event_type = 'STANDALONE_MATCH'
      then (m.details->>'scheduledStart')::timestamptz else s.scheduled_start_at end,
    'venue', case when t.event_type = 'STANDALONE_MATCH' then m.details->>'venue'
      else left(coalesce(t.sync_snapshot->>'venueName', ''), 100) end,
    'location', case when t.event_type = 'STANDALONE_MATCH'
      then concat_ws(', ', nullif(btrim(m.details->>'city'), ''), nullif(btrim(m.details->>'state'), ''))
      else concat_ws(', ', nullif(btrim(left(t.sync_snapshot->>'city', 100)), ''),
        nullif(btrim(left(t.sync_snapshot->>'state', 100)), '')) end,
    'gameType', case when t.event_type = 'STANDALONE_MATCH' then m.details->>'gameType'
      else left(coalesce(t.sync_snapshot->>'gameFormat', ''), 80) end,
    'players', case when t.event_type = 'STANDALONE_MATCH' then jsonb_build_array(
      jsonb_build_object('name', m.details->'players'->0->>'name',
        'comment', m.details->'players'->0->>'comment', 'raceTo', m.details->'players'->0->'raceTo',
        'score', m.score->'scores'->0),
      jsonb_build_object('name', m.details->'players'->1->>'name',
        'comment', m.details->'players'->1->>'comment', 'raceTo', m.details->'players'->1->'raceTo',
        'score', m.score->'scores'->1)) else null end,
    'winner', case when t.event_type = 'STANDALONE_MATCH' and m.status = 'COMPLETED'
      then m.score->'winner' else null end,
    'final', t.event_type = 'STANDALONE_MATCH' and m.status = 'COMPLETED',
    'status', case when b.status = 'LIVE' and d.status = 'LIVE'
        and d.heartbeat_at > now() - interval '90 seconds' then 'LIVE'
      when b.status = 'ENDED' or t.status::text = 'COMPLETED' then 'ENDED'
      else 'SCHEDULED' end,
    'channelId', case when b.status = 'LIVE' and d.status = 'LIVE'
      and d.heartbeat_at > now() - interval '90 seconds' then d.channel_id else null end,
    'broadcastId', case when b.status = 'LIVE' and d.status = 'LIVE'
      and d.heartbeat_at > now() - interval '90 seconds' then d.broadcast_id else null end
  )
  from public.tdtv_event_schedule s
  join public.tournaments t on t.id::text = s.tournament_id and t.owner_id = s.owner_id
  join public.profiles p on p.id = s.owner_id
  join auth.users u on u.id = s.owner_id
  left join public.standalone_matches m on m.tournament_id = t.id and m.owner_id = t.owner_id
  left join public.tdtv_broadcasts b on b.tournament_id = s.tournament_id and b.owner_id = s.owner_id
  left join public.tdtv_broadcast_directory d on d.broadcast_id = b.broadcast_id and d.relay_session_id = b.relay_session_id
  where s.tournament_id = p_event_id and s.visibility = 'PUBLIC'
    and t.sync_deleted_at is null and not t.is_template and t.sync_snapshot is not null
    and (t.event_type <> 'STANDALONE_MATCH' or m.tournament_id is not null)
    and p.status = 'ACTIVE' and (u.banned_until is null or u.banned_until <= now())
    and ((p.role in ('TD', 'VENUE_ADMIN') and p.tier in ('PRO_PLUS', 'VENUE'))
      or (p.role = 'PLATFORM_ADMIN' and p.verified and lower(p.email) = 'info@promethean-games.com'
        and lower(u.email) = lower(p.email) and u.email_confirmed_at is not null
        and exists (select 1 from public.platform_admin_config pac
          where pac.is_active and lower(pac.admin_email) = lower(p.email))))
    and not exists (select 1 from public.tdtv_director_moderation dm where dm.director_id = s.owner_id and dm.revoked)
    and not exists (select 1 from public.tdtv_channel_moderation cm where cm.channel_id = b.channel_id)
    and (b.broadcast_id is null or b.status <> 'CANCELLED');
$$;
revoke all on function public.get_public_tdtv_event(text) from public, anon, authenticated;
grant execute on function public.get_public_tdtv_event(text) to anon, authenticated;

commit;
