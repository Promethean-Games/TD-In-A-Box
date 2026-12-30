-- Matches that started before a director changed the race keep their own target (match.raceTo).
-- Forward-only: replaces function bodies only, so existing grants are preserved.
begin;

create or replace function public.tournament_match_race(p_snapshot jsonb, p_match jsonb)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p_match->>'raceTo' ~ '^([1-9]|1[01])$' then p_match->>'raceTo' else p_snapshot->>(
    case when p_match->>'stage' = 'LOSERS' then 'losersRaceTo' else 'winnersRaceTo' end ||
    case when p_snapshot->>'format' = 'MODIFIED_ELIMINATION'
      and coalesce(p_match->>'round', '') ~ '^[0-9]{1,4}$'
      and coalesce(p_snapshot->>'raceShiftStartRound', '') ~ '^[0-9]{1,4}$'
      and (p_match->>'round')::integer >= (p_snapshot->>'raceShiftStartRound')::integer
    then 'AfterShift' else '' end) end
$$;

create or replace function public.get_tournament_notification_status(p_credential text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  snapshot jsonb;
  tournament_status text;
  player_id text;
  player_name text;
  match_data jsonb;
  match_count integer;
  table_count integer;
  table_number text;
  opponent_name text;
begin
  if p_credential is null or p_credential !~ '^[0-9a-f]{64}$' then
    raise exception 'The participant link is invalid or expired.';
  end if;
  select t.sync_snapshot, c.player_id, t.status::text into snapshot, player_id, tournament_status
    from public.tournament_notification_credentials c
    join public.tournaments t on t.id::text = c.tournament_id
    where c.credential_hash = sha256(convert_to(p_credential, 'UTF8'))
      and c.revoked_at is null and c.expires_at > now() and t.sync_deleted_at is null;
  if not found or jsonb_typeof(snapshot->'players') is distinct from 'array'
    or jsonb_typeof(snapshot->'matches') is distinct from 'array' then
    raise exception 'The participant link is invalid or expired.';
  end if;
  select player->>'displayName' into player_name
    from jsonb_array_elements(snapshot->'players') player where player->>'id' = player_id;
  if player_name is null then raise exception 'The participant link is invalid or expired.'; end if;

  select count(*), (array_agg(match))[1] into match_count, match_data
    from jsonb_array_elements(snapshot->'matches') match
    where match->>'state' in ('READY', 'IN_PROGRESS')
      and jsonb_typeof(match->'entrants') = 'array'
      and jsonb_array_length(match->'entrants') = 2
      and match->'entrants'->>0 is distinct from match->'entrants'->>1
      and (match->'entrants') ? player_id
      and not exists (
        select 1 from jsonb_array_elements_text(
          case when jsonb_typeof(match->'sourceDependencies') = 'array'
            then match->'sourceDependencies' else '[]'::jsonb end
        ) dependency
        where not (case when jsonb_typeof(match->'resolvedDependencies') = 'array'
          then match->'resolvedDependencies' else '[]'::jsonb end) ? dependency
      );
  if match_count = 1 and tournament_status = 'ACTIVE' and snapshot->>'status' = 'ACTIVE' then
    select p->>'displayName' into opponent_name
      from jsonb_array_elements(snapshot->'players') p
      where p->>'id' <> player_id and (match_data->'entrants') ? (p->>'id') limit 1;
    if jsonb_typeof(snapshot->'tableAssignments') = 'object' then
      select count(*), min(key) into table_count, table_number from jsonb_each_text(snapshot->'tableAssignments')
        where value = match_data->>'id';
      if table_count <> 1 then table_number := null; end if;
    end if;
  else
    match_data := null;
  end if;
  return jsonb_build_object(
    'tournamentName', snapshot->>'name',
    'venue', snapshot->>'venueName',
    'game', snapshot->>'gameFormat',
    'status', snapshot->>'status',
    'playerName', player_name,
    'raceSettings', jsonb_build_object(
      'format', snapshot->'format', 'winnersRaceTo', snapshot->'winnersRaceTo',
      'losersRaceTo', snapshot->'losersRaceTo', 'raceShiftStartRound', snapshot->'raceShiftStartRound',
      'winnersRaceToAfterShift', snapshot->'winnersRaceToAfterShift',
      'losersRaceToAfterShift', snapshot->'losersRaceToAfterShift'
    ),
    'match', case when match_data is null then null else jsonb_build_object(
      'id', match_data->>'id', 'state', match_data->>'state',
      'table', table_number, 'opponent', opponent_name,
      'round', match_data->'round', 'stage', match_data->>'stage', 'raceTo', match_data->'raceTo'
    ) end
  );
end;
$$;

create or replace function public.claim_tournament_push_jobs()
returns table(id bigint, credential_id text, endpoint text, p256dh text, auth_secret text, kind text,
  match_id text, table_number text, tournament_name text, venue text, opponent text, race integer)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query
  with claimed as (
    update public.tournament_push_queue q set leased_until=now()+interval '60 seconds', attempts=q.attempts+1
    where q.id in (select j.id from public.tournament_push_queue j where j.finished_at is null
      and j.expires_at>now() and j.next_attempt_at<=now() and (j.leased_until is null or j.leased_until<now())
      and j.attempts<4 order by j.id for update skip locked limit 1)
    returning q.*
  )
  select q.id, encode(q.credential_hash,'hex'), s.endpoint, s.p256dh, s.auth_secret, q.kind,
    q.match_id, q.table_number, t.sync_snapshot->>'name', t.sync_snapshot->>'venueName',
    (select p->>'displayName' from jsonb_array_elements(t.sync_snapshot->'players') p
      where p->>'id' <> c.player_id and m.match->'entrants' ? (p->>'id') limit 1),
    case when public.tournament_match_race(t.sync_snapshot, m.match) ~ '^(?:[1-9]|1[01])$'
    then public.tournament_match_race(t.sync_snapshot, m.match)::integer end
  from claimed q
  join public.tournament_push_subscriptions s using (credential_hash)
  join public.tournament_notification_credentials c using (credential_hash)
  join public.tournaments t on t.id::text=c.tournament_id
  left join lateral (select x as match from jsonb_array_elements(
    case when jsonb_typeof(t.sync_snapshot->'matches')='array' then t.sync_snapshot->'matches' else '[]'::jsonb end) x
    where x->>'id'=q.match_id limit 1) m on true
  where c.revoked_at is null and c.expires_at>now() and t.sync_deleted_at is null
    and (q.kind='test' or (t.status::text='ACTIVE' and t.sync_snapshot->>'status'='ACTIVE'
      and t.sync_snapshot->'tableAssignments'->>q.table_number=q.match_id
      and m.match->>'state' in ('PENDING','READY','IN_PROGRESS') and m.match->'entrants' ? c.player_id));
end;
$$;

create or replace function public.get_tdtv_public_bracket(p_broadcast_id uuid)
returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'name', t.sync_snapshot->'name',
    'bracketGenerated', t.sync_snapshot->'bracketGenerated',
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', player->'id',
        'displayName', player->'displayName'
      )), '[]'::jsonb)
      from jsonb_array_elements(
        case when jsonb_typeof(t.sync_snapshot->'players') = 'array'
          then t.sync_snapshot->'players' else '[]'::jsonb end
      ) as player
    ),
    'matches', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', match->'id',
        'stage', match->'stage',
        'round', match->'round',
        'slot', match->'slot',
        'entrants', match->'entrants',
        'winnerId', match->'winnerId',
        'state', match->'state',
        'score', match->'result'->'score',
        'raceTo', case when public.tournament_match_race(t.sync_snapshot, match) ~ '^(?:[1-9]|1[01])$'
          then public.tournament_match_race(t.sync_snapshot, match)::integer end
      )), '[]'::jsonb)
      from jsonb_array_elements(
        case when jsonb_typeof(t.sync_snapshot->'matches') = 'array'
          then t.sync_snapshot->'matches' else '[]'::jsonb end
      ) as match
    )
  )
  from public.tdtv_broadcast_directory d
  join public.tdtv_broadcasts b on b.broadcast_id = d.broadcast_id
  join public.tournaments t on t.id::text = b.tournament_id and t.owner_id = b.owner_id
  where d.broadcast_id = p_broadcast_id
    and d.status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED')
    and b.status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED')
    and t.sync_deleted_at is null
    and t.sync_snapshot is not null;
$$;

create or replace function public.get_public_tournament_bracket(p_code text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', player_id, 'name', display_name))
      from public.tournament_roster(t.sync_snapshot)), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(jsonb_build_object('id', m->>'id', 'round', m->'round', 'slot', m->'slot',
      'stage', m->>'stage', 'state', m->>'state', 'entrants', m->'entrants', 'winnerId', m->>'winnerId',
      'score', m->'result'->>'score',
      'raceTo', case when public.tournament_match_race(t.sync_snapshot, m) ~ '^(?:[1-9]|1[01])$'
        then public.tournament_match_race(t.sync_snapshot, m)::integer end))
      from public.tournament_matches(t.sync_snapshot) m), '[]'::jsonb),
    'tables', coalesce(t.sync_snapshot->'tableAssignments', '{}'::jsonb))
  from public.tournaments t where t.id = public.visible_tournament_id(p_code) and t.sync_deleted_at is null
$$;

commit;
