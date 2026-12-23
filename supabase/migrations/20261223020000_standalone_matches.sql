begin;

alter table public.tournaments
  add column if not exists event_type text not null default 'STANDARD'
  check (event_type in ('STANDARD', 'STANDALONE_MATCH'));

-- Match storage has the same tournament ID type as the installed schema.
do $$
declare tournament_id_type text;
begin
  select format_type(a.atttypid, a.atttypmod) into tournament_id_type
  from pg_attribute a
  where a.attrelid = 'public.tournaments'::regclass and a.attname = 'id' and not a.attisdropped;
  execute format($sql$
    create table public.standalone_matches (
      tournament_id %s primary key references public.tournaments(id) on delete cascade,
      owner_id uuid not null,
      details jsonb not null,
      score jsonb not null,
      status text not null default 'SCHEDULED' check (status in ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED')),
      version bigint not null default 1 check (version > 0),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      completed_at timestamptz
    )
  $sql$, tournament_id_type);
end;
$$;

create table public.standalone_match_requests (
  tournament_id text not null,
  request_id uuid not null,
  payload jsonb not null,
  response jsonb not null,
  primary key (tournament_id, request_id)
);

create table public.standalone_match_public (
  tournament_id text primary key,
  data jsonb not null,
  version bigint not null
);

alter table public.standalone_matches enable row level security;
alter table public.standalone_match_requests enable row level security;
alter table public.standalone_match_public enable row level security;
revoke all on public.standalone_matches, public.standalone_match_requests, public.standalone_match_public
  from public, anon, authenticated;

create function public.standalone_match_is_published(p_tournament_id text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.standalone_matches m
    join public.tdtv_broadcasts b on b.tournament_id = m.tournament_id::text and b.owner_id = m.owner_id
    join public.tdtv_broadcast_directory d on d.broadcast_id = b.broadcast_id
    where m.tournament_id::text = p_tournament_id
      and b.status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED')
      and d.status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED')
  );
$$;
revoke all on function public.standalone_match_is_published(text) from public, anon, authenticated;
grant execute on function public.standalone_match_is_published(text) to anon, authenticated;
create policy "published_standalone_matches_are_public" on public.standalone_match_public
  for select to anon, authenticated using (public.standalone_match_is_published(tournament_id));
grant select on public.standalone_match_public to anon, authenticated;

do $$ begin
  alter publication supabase_realtime add table public.standalone_match_public;
exception when undefined_object or duplicate_object then null;
end $$;

-- Only standard tournaments may be mutated through the generic table policy.
drop policy if exists "owners_and_platform_admins_can_manage_tournaments" on public.tournaments;
create policy "owners_and_admins_read_tournaments" on public.tournaments for select to authenticated
  using (public.is_platform_admin_user() or
    (owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic')));
create policy "owners_and_admins_insert_standard_tournaments" on public.tournaments for insert to authenticated
  with check (event_type = 'STANDARD' and
    (public.is_platform_admin_user() or (owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic'))));
create policy "owners_and_admins_update_standard_tournaments" on public.tournaments for update to authenticated
  using (event_type = 'STANDARD' and
    (public.is_platform_admin_user() or (owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic'))))
  with check (event_type = 'STANDARD' and
    (public.is_platform_admin_user() or (owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic'))));
create policy "owners_and_admins_delete_standard_tournaments" on public.tournaments for delete to authenticated
  using (event_type = 'STANDARD' and
    (public.is_platform_admin_user() or (owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic'))));

create function public.guard_standalone_tournament()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.event_type is distinct from old.event_type then
    raise exception 'Tournament event type cannot be changed.';
  end if;
  if new.event_type = 'STANDALONE_MATCH' and
    (new.sync_snapshot is not null or new.is_template or new.owner_id is null) then
    raise exception 'Invalid standalone tournament.';
  end if;
  return new;
end;
$$;
create trigger guard_standalone_tournament before insert or update on public.tournaments
  for each row execute function public.guard_standalone_tournament();

create function public.check_standalone_relationship()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare tournament_key text;
begin
  if tg_table_name = 'tournaments' then
    tournament_key := coalesce(new.id::text, old.id::text);
  else
    tournament_key := coalesce(new.tournament_id::text, old.tournament_id::text);
  end if;
  if exists (select 1 from public.tournaments t where t.id::text = tournament_key and t.event_type = 'STANDALONE_MATCH')
    and not exists (
      select 1 from public.standalone_matches m join public.tournaments t on t.id = m.tournament_id
      where t.id::text = tournament_key and m.owner_id = t.owner_id
    ) then
    raise exception 'A standalone tournament requires exactly one match owned by its director.';
  end if;
  if exists (
    select 1 from public.standalone_matches m join public.tournaments t on t.id = m.tournament_id
    where t.id::text = tournament_key and (t.event_type <> 'STANDALONE_MATCH' or m.owner_id is distinct from t.owner_id)
  ) then raise exception 'Invalid standalone match ownership.'; end if;
  return null;
end;
$$;
create constraint trigger standalone_tournament_has_match after insert or update on public.tournaments
  deferrable initially deferred for each row execute function public.check_standalone_relationship();
create constraint trigger standalone_match_has_tournament after insert or update or delete on public.standalone_matches
  deferrable initially deferred for each row execute function public.check_standalone_relationship();

create function public.reject_standalone_registered_player()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.tournaments where id = new.tournament_id and event_type = 'STANDALONE_MATCH') then
    raise exception 'Standalone matches do not accept registered tournament players.';
  end if;
  return new;
end;
$$;
create trigger reject_standalone_registered_player before insert or update on public.tournament_players
  for each row execute function public.reject_standalone_registered_player();

create function public.check_standalone_broadcast_owner()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.tournaments t where t.id::text = new.tournament_id
    and t.event_type = 'STANDALONE_MATCH' and t.owner_id is distinct from new.owner_id) then
    raise exception 'Standalone tournament is not owned by this director.';
  end if;
  return new;
end;
$$;
create trigger check_standalone_broadcast_owner before insert or update of owner_id, tournament_id
  on public.tdtv_broadcasts for each row execute function public.check_standalone_broadcast_owner();

create or replace function public.end_completed_tournament_broadcast()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status::text = 'COMPLETED' and new.event_type = 'STANDARD' then
    update public.tdtv_broadcasts set status = 'ENDED', ended_at = coalesce(ended_at, now()), updated_at = clock_timestamp()
      where owner_id = new.owner_id and tournament_id = new.id::text and status not in ('ENDED', 'CANCELLED');
    update public.tdtv_broadcast_directory d
      set status = b.status, ended_at = b.ended_at, updated_at = clock_timestamp()
      from public.tdtv_broadcasts b
      where b.owner_id = new.owner_id and b.tournament_id = new.id::text
        and b.status = 'ENDED' and d.broadcast_id = b.broadcast_id;
  end if;
  return new;
end;
$$;

create or replace function public.reject_completed_tournament_broadcast()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare event_kind text;
begin
  if new.status in ('ENDED', 'CANCELLED') then return new; end if;
  select t.event_type into event_kind from public.tournaments t
    where t.owner_id = new.owner_id and t.id::text = new.tournament_id and t.status::text = 'COMPLETED';
  if event_kind is null then return new; end if;
  if event_kind = 'STANDARD' or tg_op = 'INSERT' then
    raise exception 'A completed tournament cannot be published to TDTV.';
  end if;
  if old.status not in ('LIVE', 'INTERRUPTED', 'STANDBY')
    or new.status not in ('LIVE', 'INTERRUPTED', 'STANDBY')
    or old.relay_session_id is distinct from new.relay_session_id
    or old.broadcast_id is distinct from new.broadcast_id
    or old.owner_id is distinct from new.owner_id or old.tournament_id is distinct from new.tournament_id
    or old.channel_id is distinct from new.channel_id then
    raise exception 'A completed match broadcast cannot be restarted or replaced.';
  end if;
  return new;
end;
$$;

create or replace function public.get_tdtv_broadcast_directory()
returns table (
  broadcast_id uuid, channel_id text, channel_number text, title text, venue_name text,
  format text, time_zone text, public_info jsonb, scheduled_start_at timestamptz,
  scheduled_end_at timestamptz, status text, started_at timestamptz, ended_at timestamptz,
  heartbeat_at timestamptz, updated_at timestamptz, relay_session_id uuid, camera_available boolean
)
language sql stable security definer set search_path = public, pg_temp as $$
  select d.broadcast_id, d.channel_id, d.channel_number, d.title, d.venue_name, d.format, d.time_zone,
    d.public_info, d.scheduled_start_at, d.scheduled_end_at,
    case when d.status = 'LIVE' and (d.heartbeat_at is null or d.heartbeat_at < now() - interval '90 seconds')
      then 'INTERRUPTED' else d.status end,
    d.started_at, d.ended_at, d.heartbeat_at, d.updated_at, d.relay_session_id,
    exists (
      select 1 from public.tdtv_broadcasts b
      join public.tournaments t on t.id::text = b.tournament_id and t.owner_id = b.owner_id
      join public.tournament_camera_presence p on p.owner_id = b.owner_id and p.tournament_id = b.tournament_id
      where b.broadcast_id = d.broadcast_id and b.status = 'LIVE'
        and b.relay_session_id = d.relay_session_id and t.sync_deleted_at is null
        and (t.status::text <> 'COMPLETED' or t.event_type = 'STANDALONE_MATCH')
        and p.camera_count > 0 and p.updated_at > now() - interval '90 seconds'
    )
  from public.tdtv_broadcast_directory d order by d.scheduled_start_at, d.channel_id;
$$;
revoke all on function public.get_tdtv_broadcast_directory() from public, anon, authenticated;
grant execute on function public.get_tdtv_broadcast_directory() to anon, authenticated;

create function public.validate_standalone_details(p_details jsonb)
returns void language plpgsql stable set search_path = public, pg_temp as $$
declare player jsonb; target text;
begin
  if jsonb_typeof(p_details) is distinct from 'object'
    or jsonb_typeof(p_details->'players') is distinct from 'array'
    or jsonb_array_length(p_details->'players') <> 2
    or jsonb_typeof(p_details->'title') is distinct from 'string'
    or length(p_details->>'title') > 120
    or jsonb_typeof(p_details->'venue') is distinct from 'string'
    or length(btrim(p_details->>'venue')) not between 1 and 100
    or jsonb_typeof(p_details->'city') is distinct from 'string'
    or length(p_details->>'city') > 100
    or jsonb_typeof(p_details->'state') is distinct from 'string'
    or length(p_details->>'state') > 100
    or jsonb_typeof(p_details->'payout') is distinct from 'string'
    or length(p_details->>'payout') > 500
    or jsonb_typeof(p_details->'scheduledStart') is distinct from 'string'
    or nullif(p_details->>'scheduledStart', '') is null
    or p_details->>'gameType' not in ('8-Ball', '9-Ball', '10-Ball', 'One Pocket', 'Straight Pool', 'Banks', 'Other')
    or p_details->>'breakFormat' not in ('WINNER', 'ALTERNATE', 'LOSER')
    or jsonb_typeof(p_details->'openingBreaker') is distinct from 'number'
    or p_details->>'openingBreaker' not in ('0', '1')
    or p_details->>'gameType' is null or p_details->>'breakFormat' is null then
    raise exception 'Invalid standalone match details.';
  end if;
  if not isfinite((p_details->>'scheduledStart')::timestamptz) then
    raise exception 'A finite scheduled date and time is required.';
  end if;
  for player in select value from jsonb_array_elements(p_details->'players') loop
    target := player->>'raceTo';
    if jsonb_typeof(player) is distinct from 'object'
      or jsonb_typeof(player->'name') is distinct from 'string'
      or length(btrim(player->>'name')) not between 1 and 100
      or jsonb_typeof(player->'comment') is distinct from 'string'
      or length(player->>'comment') > 40
      or jsonb_typeof(player->'raceTo') is distinct from 'number'
      or target !~ '^(?:[1-9]|10|11)$' then
      raise exception 'Invalid standalone player details.';
    end if;
  end loop;
  if length(coalesce(nullif(btrim(p_details->>'title'), ''),
      btrim(p_details->'players'->0->>'name') || ' vs. ' || btrim(p_details->'players'->1->>'name'))) > 120
    or lower(btrim(p_details->>'title')) = 'info'
    or length(concat_ws(', ', nullif(btrim(p_details->>'city'), ''), nullif(btrim(p_details->>'state'), ''))) > 180 then
    raise exception 'Match title or location exceeds TDTV publication limits.';
  end if;
end;
$$;
revoke all on function public.validate_standalone_details(jsonb) from public, anon, authenticated;

create function public.standalone_public_data(p_details jsonb, p_score jsonb, p_status text)
returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'title', coalesce(nullif(btrim(p_details->>'title'), ''),
      btrim(p_details->'players'->0->>'name') || ' vs. ' || btrim(p_details->'players'->1->>'name')),
    'venue', p_details->'venue', 'city', p_details->'city', 'state', p_details->'state',
    'scheduledStart', p_details->'scheduledStart', 'gameType', p_details->'gameType',
    'players', jsonb_build_array(
      jsonb_build_object('name', p_details->'players'->0->'name', 'comment', p_details->'players'->0->'comment',
        'raceTo', p_details->'players'->0->'raceTo', 'score', p_score->'scores'->0),
      jsonb_build_object('name', p_details->'players'->1->'name', 'comment', p_details->'players'->1->'comment',
        'raceTo', p_details->'players'->1->'raceTo', 'score', p_score->'scores'->1)),
    'breaker', p_score->'breaker', 'winner', p_score->'winner', 'status', p_status
  );
$$;
revoke all on function public.standalone_public_data(jsonb, jsonb, text) from public, anon, authenticated;

create function public.sync_standalone_public()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.standalone_match_public(tournament_id, data, version)
    values (new.tournament_id::text, public.standalone_public_data(new.details, new.score, new.status), new.version)
  on conflict (tournament_id) do update set data = excluded.data, version = excluded.version;
  return new;
end;
$$;
create trigger sync_standalone_public after insert or update on public.standalone_matches
  for each row execute function public.sync_standalone_public();

create function public.delete_standalone_public()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.standalone_match_public where tournament_id = old.tournament_id::text;
  delete from public.standalone_match_requests where tournament_id = old.tournament_id::text;
  return old;
end;
$$;
create trigger delete_standalone_public after delete on public.standalone_matches
  for each row execute function public.delete_standalone_public();

create function public.create_standalone_match(p_tournament_id uuid, p_request_id uuid, p_details jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  existing public.standalone_match_requests%rowtype;
  result jsonb;
  initial_score jsonb;
  clean_details jsonb;
  title text;
begin
  if auth.uid() is null or not public.director_server_entitled(auth.uid(), 'tournament.basic') then
    raise exception 'An active director account is required.';
  end if;
  if p_tournament_id is null or p_request_id is null then raise exception 'Match and request IDs are required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('standalone:' || p_tournament_id::text, 0));
  select * into existing from public.standalone_match_requests
    where tournament_id = p_tournament_id::text and request_id = p_request_id;
  if found then
    if existing.payload is distinct from jsonb_build_object('owner', auth.uid(), 'details', p_details) then
      raise exception 'Request ID already used with different data.';
    end if;
    return existing.response;
  end if;
  if exists (select 1 from public.tournaments where id::text = p_tournament_id::text) then
    raise exception 'Tournament ID already exists.';
  end if;
  perform public.validate_standalone_details(p_details);
  clean_details := jsonb_build_object(
    'title', p_details->'title', 'venue', p_details->'venue', 'city', p_details->'city',
    'state', p_details->'state', 'scheduledStart', p_details->'scheduledStart', 'gameType', p_details->'gameType',
    'payout', p_details->'payout', 'breakFormat', p_details->'breakFormat', 'openingBreaker', p_details->'openingBreaker',
    'players', jsonb_build_array(
      jsonb_build_object('name', p_details->'players'->0->'name', 'comment', p_details->'players'->0->'comment', 'raceTo', p_details->'players'->0->'raceTo'),
      jsonb_build_object('name', p_details->'players'->1->'name', 'comment', p_details->'players'->1->'comment', 'raceTo', p_details->'players'->1->'raceTo'))
  );
  initial_score := jsonb_build_object('scores', jsonb_build_array(0, 0), 'breaker', clean_details->'openingBreaker',
    'breakerRevision', 0, 'winner', null, 'history', '[]'::jsonb);
  title := public.standalone_public_data(clean_details, initial_score, 'SCHEDULED')->>'title';
  insert into public.tournaments(id, owner_id, name, format, status, seeding_method, table_count,
    is_template, entry_fee, green_fee, payout_positions, event_type)
  values (p_tournament_id, auth.uid(), title, 'SINGLE_ELIMINATION', 'READY', 'ENTERED', 1,
    false, 0, 0, 1, 'STANDALONE_MATCH');
  insert into public.standalone_matches(tournament_id, owner_id, details, score)
    select id, auth.uid(), clean_details, initial_score from public.tournaments where id::text = p_tournament_id::text;
  result := jsonb_build_object('tournamentId', p_tournament_id, 'details', clean_details, 'score', initial_score,
    'status', 'SCHEDULED', 'version', 1);
  insert into public.standalone_match_requests values
    (p_tournament_id::text, p_request_id, jsonb_build_object('owner', auth.uid(), 'details', p_details), result);
  return result;
end;
$$;

create function public.get_standalone_match(p_tournament_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare result jsonb;
begin
  if auth.uid() is null or not public.director_server_entitled(auth.uid(), 'tournament.basic') then
    raise exception 'An active director account is required.';
  end if;
  select jsonb_build_object('tournamentId', m.tournament_id, 'details', m.details, 'score', m.score,
    'status', m.status, 'version', m.version, 'createdAt', m.created_at,
    'updatedAt', m.updated_at, 'completedAt', m.completed_at)
  into result from public.standalone_matches m
  where m.tournament_id::text = p_tournament_id::text and m.owner_id = auth.uid();
  if result is null then raise exception 'Match not found for the signed-in director.'; end if;
  return result;
end;
$$;

create function public.mutate_standalone_match(
  p_tournament_id uuid, p_request_id uuid, p_expected_version bigint, p_command jsonb
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m public.standalone_matches%rowtype;
  previous public.standalone_match_requests%rowtype;
  request_payload jsonb;
  action text;
  player integer;
  delta integer;
  scores integer[];
  breaker integer;
  revision integer;
  history jsonb;
  saved jsonb;
  next_details jsonb;
  next_score jsonb;
  next_status text;
  result jsonb;
begin
  if auth.uid() is null or not public.director_server_entitled(auth.uid(), 'tournament.basic') then
    raise exception 'An active director account is required.';
  end if;
  if p_request_id is null or p_tournament_id is null or p_expected_version is null
    or jsonb_typeof(p_command) is distinct from 'object' then raise exception 'Invalid match request.'; end if;
  select * into m from public.standalone_matches
    where tournament_id::text = p_tournament_id::text and owner_id = auth.uid() for update;
  if not found then raise exception 'Match not found for the signed-in director.'; end if;
  request_payload := jsonb_build_object('owner', auth.uid(), 'version', p_expected_version, 'command', p_command);
  select * into previous from public.standalone_match_requests
    where tournament_id = p_tournament_id::text and request_id = p_request_id;
  if found then
    if previous.payload is distinct from request_payload then raise exception 'Request ID already used with different data.'; end if;
    return previous.response;
  end if;
  if m.version <> p_expected_version then raise exception 'Match changed elsewhere. Reload before retrying.'; end if;
  action := p_command->>'action';
  next_details := m.details;
  next_score := m.score;
  next_status := m.status;
  scores := array[(m.score->'scores'->>0)::integer, (m.score->'scores'->>1)::integer];
  breaker := (m.score->>'breaker')::integer;
  revision := (m.score->>'breakerRevision')::integer;
  history := m.score->'history';
  if m.status = 'COMPLETED' then raise exception 'The match is already complete.'; end if;
  if action = 'EDIT' then
    if m.status <> 'SCHEDULED' or jsonb_array_length(history) <> 0 then raise exception 'Only a scheduled match can be edited.'; end if;
    perform 1 from public.tdtv_broadcasts where tournament_id = m.tournament_id::text and owner_id = m.owner_id for update;
    if exists (select 1 from public.tdtv_broadcasts where tournament_id = m.tournament_id::text
      and owner_id = m.owner_id and status <> 'SCHEDULED') then
      raise exception 'Only a scheduled broadcast can be edited.';
    end if;
    perform public.validate_standalone_details(p_command->'details');
    next_details := jsonb_build_object(
      'title', p_command->'details'->'title', 'venue', p_command->'details'->'venue', 'city', p_command->'details'->'city',
      'state', p_command->'details'->'state', 'scheduledStart', p_command->'details'->'scheduledStart',
      'gameType', p_command->'details'->'gameType', 'payout', p_command->'details'->'payout',
      'breakFormat', p_command->'details'->'breakFormat', 'openingBreaker', p_command->'details'->'openingBreaker',
      'players', jsonb_build_array(
        jsonb_build_object('name', p_command->'details'->'players'->0->'name', 'comment', p_command->'details'->'players'->0->'comment', 'raceTo', p_command->'details'->'players'->0->'raceTo'),
        jsonb_build_object('name', p_command->'details'->'players'->1->'name', 'comment', p_command->'details'->'players'->1->'comment', 'raceTo', p_command->'details'->'players'->1->'raceTo'))
    );
    next_score := jsonb_set(next_score, '{breaker}', next_details->'openingBreaker');
    next_score := jsonb_set(next_score, '{breakerRevision}', '0'::jsonb);
    update public.tdtv_broadcasts b set
      title = public.standalone_public_data(next_details, next_score, next_status)->>'title',
      venue_name = next_details->>'venue', format = next_details->>'gameType',
      scheduled_start_at = (next_details->>'scheduledStart')::timestamptz,
      public_info = jsonb_set(jsonb_set(b.public_info, '{location}',
        to_jsonb(concat_ws(', ', nullif(btrim(next_details->>'city'), ''), nullif(btrim(next_details->>'state'), '')))),
        '{now}', to_jsonb(public.standalone_public_data(next_details, next_score, next_status)->>'title')),
      updated_at = clock_timestamp()
    where b.tournament_id = m.tournament_id::text and b.owner_id = m.owner_id and b.status = 'SCHEDULED';
    update public.tdtv_broadcast_directory d set
      title = b.title, venue_name = b.venue_name, format = b.format,
      scheduled_start_at = b.scheduled_start_at, public_info = b.public_info, updated_at = b.updated_at
    from public.tdtv_broadcasts b where b.tournament_id = m.tournament_id::text
      and b.owner_id = m.owner_id and d.broadcast_id = b.broadcast_id;
  elsif action = 'SCORE' then
    if jsonb_typeof(p_command->'player') is distinct from 'number' or p_command->>'player' not in ('0', '1')
      or jsonb_typeof(p_command->'delta') is distinct from 'number' or p_command->>'delta' not in ('1', '-1') then
      raise exception 'Invalid score action.';
    end if;
    player := (p_command->>'player')::integer;
    delta := (p_command->>'delta')::integer;
    if delta = 1 and (scores[1] >= (m.details->'players'->0->>'raceTo')::integer
      or scores[2] >= (m.details->'players'->1->>'raceTo')::integer) then
      raise exception 'Confirm the winner or correct the score first.';
    end if;
    if scores[player + 1] + delta < 0 or scores[player + 1] + delta > (m.details->'players'->player->>'raceTo')::integer then
      raise exception 'Score must be between zero and the race target.';
    end if;
    history := history || jsonb_build_array(jsonb_build_object('scores', to_jsonb(scores),
      'breaker', breaker, 'breakerRevision', revision));
    scores[player + 1] := scores[player + 1] + delta;
    if delta = 1 then
      breaker := case m.details->>'breakFormat' when 'WINNER' then player
        when 'LOSER' then 1 - player else 1 - breaker end;
    end if;
    next_status := 'IN_PROGRESS';
    next_score := jsonb_set(jsonb_set(jsonb_set(next_score, '{scores}', to_jsonb(scores)),
      '{breaker}', to_jsonb(breaker)), '{history}', history);
  elsif action = 'BREAKER' then
    if jsonb_typeof(p_command->'player') is distinct from 'number' or p_command->>'player' not in ('0', '1') then
      raise exception 'Invalid breaker.';
    end if;
    next_score := jsonb_set(jsonb_set(next_score, '{breaker}', p_command->'player'),
      '{breakerRevision}', to_jsonb(revision + 1));
  elsif action = 'UNDO' then
    if jsonb_array_length(history) = 0 then raise exception 'There is no scoring action to undo.'; end if;
    saved := history->(jsonb_array_length(history) - 1);
    next_score := jsonb_set(next_score, '{scores}', saved->'scores');
    if revision = (saved->>'breakerRevision')::integer then
      next_score := jsonb_set(next_score, '{breaker}', saved->'breaker');
    end if;
    next_score := jsonb_set(next_score, '{history}', history - (jsonb_array_length(history) - 1));
  elsif action = 'CONFIRM_WINNER' then
    if scores[1] >= (m.details->'players'->0->>'raceTo')::integer then player := 0;
    elsif scores[2] >= (m.details->'players'->1->>'raceTo')::integer then player := 1;
    else raise exception 'No player has reached their race target.'; end if;
    next_score := jsonb_set(next_score, '{winner}', to_jsonb(player));
    next_status := 'COMPLETED';
  else
    raise exception 'Invalid match action.';
  end if;
  update public.standalone_matches set details = next_details, score = next_score, status = next_status,
    version = version + 1, updated_at = clock_timestamp(),
    completed_at = case when next_status = 'COMPLETED' then now() else null end
  where tournament_id = m.tournament_id returning * into m;
  update public.tournaments set name = public.standalone_public_data(next_details, next_score, next_status)->>'title',
    status = case when next_status = 'COMPLETED' then 'COMPLETED' when next_status = 'IN_PROGRESS' then 'ACTIVE' else 'READY' end,
    updated_at = now() where id = m.tournament_id and owner_id = auth.uid();
  result := public.get_standalone_match(p_tournament_id);
  insert into public.standalone_match_requests values (p_tournament_id::text, p_request_id, request_payload, result);
  return result;
end;
$$;

create function public.get_standalone_match_history()
returns setof jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.director_server_entitled(auth.uid(), 'tournament.basic') then
    raise exception 'An active director account is required.';
  end if;
  return query select jsonb_build_object('tournamentId', m.tournament_id, 'details', m.details, 'score', m.score,
    'status', m.status, 'version', m.version, 'createdAt', m.created_at, 'updatedAt', m.updated_at,
    'completedAt', m.completed_at, 'broadcastId', b.broadcast_id, 'channelId', b.channel_id,
    'broadcastStartedAt', b.started_at, 'broadcastEndedAt', b.ended_at)
  from public.standalone_matches m left join public.tdtv_broadcasts b
    on b.tournament_id = m.tournament_id::text and b.owner_id = m.owner_id
  where m.owner_id = auth.uid() and m.status = 'COMPLETED'
  order by m.completed_at desc, m.tournament_id;
end;
$$;

create function public.get_public_standalone_match(p_broadcast_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('tournamentId', p.tournament_id, 'data', p.data, 'version', p.version)
  from public.standalone_match_public p
  join public.standalone_matches m on m.tournament_id::text = p.tournament_id
  join public.tdtv_broadcasts b on b.owner_id = m.owner_id and b.tournament_id = p.tournament_id
  join public.tdtv_broadcast_directory d on d.broadcast_id = b.broadcast_id
  where b.broadcast_id = p_broadcast_id and public.standalone_match_is_published(p.tournament_id);
$$;

revoke all on function public.create_standalone_match(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.get_standalone_match(uuid) from public, anon, authenticated;
revoke all on function public.mutate_standalone_match(uuid, uuid, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.get_standalone_match_history() from public, anon, authenticated;
revoke all on function public.get_public_standalone_match(uuid) from public, anon, authenticated;
grant execute on function public.create_standalone_match(uuid, uuid, jsonb) to authenticated;
grant execute on function public.get_standalone_match(uuid) to authenticated;
grant execute on function public.mutate_standalone_match(uuid, uuid, bigint, jsonb) to authenticated;
grant execute on function public.get_standalone_match_history() to authenticated;
grant execute on function public.get_public_standalone_match(uuid) to anon, authenticated;

commit;
