begin;

-- Keep the existing standard save implementation unchanged.
alter function public.save_director_tournament(uuid, uuid, bigint, jsonb, boolean)
  rename to save_standard_director_tournament;
revoke all on function public.save_standard_director_tournament(uuid, uuid, bigint, jsonb, boolean)
  from public, anon, authenticated;

create or replace function public.guard_standalone_tournament()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.event_type is distinct from old.event_type then
    raise exception 'Tournament event type cannot be changed.';
  end if;
  if new.event_type = 'STANDALONE_MATCH' and (new.is_template or new.owner_id is null) then
    raise exception 'Invalid standalone tournament.';
  end if;
  return new;
end;
$$;

-- Only the tournament snapshot projection trigger may write these local players.
create or replace function public.reject_standalone_registered_player()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if pg_trigger_depth() < 2 and (
    (tg_op <> 'DELETE' and exists (select 1 from public.tournaments where id = new.tournament_id and event_type = 'STANDALONE_MATCH'))
    or (tg_op <> 'INSERT' and exists (select 1 from public.tournaments where id = old.tournament_id and event_type = 'STANDALONE_MATCH'))
  ) then
    raise exception 'Standalone matches do not accept registered tournament players.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger reject_standalone_deleted_player before delete on public.tournament_players
  for each row execute function public.reject_standalone_registered_player();

create function public.project_standalone_snapshot_players()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.event_type <> 'STANDALONE_MATCH' or new.sync_snapshot is null then return new; end if;
  if exists (select 1 from public.tournament_players where tournament_id = new.id
    and id::text not in (new.sync_snapshot->'players'->0->>'id', new.sync_snapshot->'players'->1->>'id')) then
    raise exception 'Existing tournament players do not match this standalone snapshot.';
  end if;
  update public.tournament_players p set display_name = player->>'displayName',
    seed = (player->>'seed')::integer, wins = (player->>'wins')::integer,
    losses = (player->>'losses')::integer, eliminated = (player->>'eliminated')::boolean
  from jsonb_array_elements(new.sync_snapshot->'players') as player
  where p.tournament_id = new.id and p.id::text = player->>'id';
  insert into public.tournament_players (id, tournament_id, display_name, seed, wins, losses, eliminated)
  select (player->>'id')::uuid, new.id, player->>'displayName', (player->>'seed')::integer,
    (player->>'wins')::integer, (player->>'losses')::integer, (player->>'eliminated')::boolean
  from jsonb_array_elements(new.sync_snapshot->'players') as player
  where not exists (select 1 from public.tournament_players p where p.id::text = player->>'id' and p.tournament_id = new.id);
  if (select count(*) from public.tournament_players where tournament_id = new.id) <> 2 then
    raise exception 'Standalone player IDs must belong to this tournament.';
  end if;
  return new;
end;
$$;
create trigger project_standalone_snapshot_players
  after insert or update of sync_snapshot on public.tournaments
  for each row execute function public.project_standalone_snapshot_players();
revoke all on function public.project_standalone_snapshot_players() from public, anon, authenticated;

-- The score and details remain authoritative in standalone_matches. The normal
-- tournament snapshot is a versioned projection used by the tournament UI.
create function public.project_standalone_tournament_snapshot()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  snapshot jsonb;
  players jsonb;
  match_data jsonb;
  winner integer;
  winner_id text;
  loser_id text;
  result_data jsonb;
  next_status text;
  i integer;
begin
  select sync_snapshot into snapshot from public.tournaments where id = new.tournament_id for update;
  if snapshot is null then return new; end if;
  players := snapshot->'players';
  winner := (new.score->>'winner')::integer;
  for i in 0..1 loop
    players := jsonb_set(players, array[i::text, 'displayName'], to_jsonb(btrim(new.details->'players'->i->>'name')));
    players := jsonb_set(players, array[i::text, 'wins'], to_jsonb(case when winner = i then 1 else 0 end));
    players := jsonb_set(players, array[i::text, 'losses'], to_jsonb(case when winner is not null and winner <> i then 1 else 0 end));
    players := jsonb_set(players, array[i::text, 'eliminated'], to_jsonb(winner is not null and winner <> i));
    if winner is not null then
      players := jsonb_set(players, array[i::text, 'status'],
        to_jsonb(case when winner = i then 'ACTIVE' else 'ELIMINATED' end));
    end if;
  end loop;
  match_data := snapshot->'matches'->0;
  if winner is not null then
    winner_id := players->winner->>'id';
    loser_id := players->(1-winner)->>'id';
    result_data := jsonb_build_object('winnerId', winner_id, 'loserId', loser_id,
      'score', (new.score->'scores'->>0) || '-' || (new.score->'scores'->>1));
  else
    result_data := 'null'::jsonb;
  end if;
  match_data := jsonb_set(match_data, '{winnerId}', coalesce(to_jsonb(winner_id), 'null'::jsonb));
  match_data := jsonb_set(match_data, '{loserId}', coalesce(to_jsonb(loser_id), 'null'::jsonb));
  match_data := jsonb_set(match_data, '{result}', result_data);
  match_data := jsonb_set(match_data, '{state}', to_jsonb(case
    when new.status = 'COMPLETED' then 'COMPLETE'
    when new.status = 'IN_PROGRESS' then 'IN_PROGRESS' else 'READY' end));
  next_status := case when new.status = 'COMPLETED' then 'COMPLETED'
    when new.status = 'IN_PROGRESS' then 'ACTIVE' else 'READY' end;
  snapshot := jsonb_set(snapshot, '{players}', players);
  snapshot := jsonb_set(snapshot, '{matches}', jsonb_build_array(match_data));
  snapshot := jsonb_set(snapshot, '{result}', case when winner is null then 'null'::jsonb
    else jsonb_build_object('winnerId', winner_id, 'standings', jsonb_build_array(winner_id, loser_id)) end);
  snapshot := jsonb_set(snapshot, '{name}', to_jsonb(public.standalone_public_data(new.details, new.score, new.status)->>'title'));
  snapshot := jsonb_set(snapshot, '{status}', to_jsonb(next_status));
  snapshot := jsonb_set(snapshot, '{venueName}', new.details->'venue');
  snapshot := jsonb_set(snapshot, '{city}', new.details->'city');
  snapshot := jsonb_set(snapshot, '{state}', new.details->'state');
  snapshot := jsonb_set(snapshot, '{date}', new.details->'scheduledStart');
  update public.tournaments set sync_snapshot = snapshot, updated_at = clock_timestamp()
    where id = new.tournament_id;
  return new;
end;
$$;
create trigger project_standalone_tournament_snapshot
  after update of details, score, status on public.standalone_matches
  for each row execute function public.project_standalone_tournament_snapshot();
revoke all on function public.project_standalone_tournament_snapshot() from public, anon, authenticated;

create function public.save_director_tournament(
  p_owner_id uuid, p_id uuid, p_expected_revision bigint, p_snapshot jsonb, p_delete boolean default false
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t public.tournaments%rowtype;
  m public.standalone_matches%rowtype;
  details jsonb;
  snapshot jsonb;
  p0 jsonb;
  p1 jsonb;
  match_data jsonb;
  next_revision bigint;
  event_kind text;
begin
  if auth.uid() is null or auth.uid() is distinct from p_owner_id
    or not public.director_server_entitled(auth.uid(), 'tournament.basic') then
    raise exception 'An active director account is required.';
  end if;
  if p_id is null or p_expected_revision is null or p_expected_revision < 0
    or jsonb_typeof(p_snapshot) is distinct from 'object'
    or p_snapshot->>'id' is distinct from p_id::text then
    raise exception 'Invalid tournament snapshot.';
  end if;
  event_kind := coalesce(p_snapshot->>'eventType', 'STANDARD');
  if event_kind not in ('STANDARD', 'STANDALONE_MATCH') then raise exception 'Invalid tournament event type.'; end if;
  select * into t from public.tournaments where id::text = p_id::text;
  if found and t.owner_id is distinct from auth.uid() then
    raise exception 'Tournament is not available to this account.';
  end if;
  if found and t.event_type is distinct from event_kind then
    raise exception 'Tournament event type cannot be changed.';
  end if;
  if event_kind = 'STANDARD' then
    return public.save_standard_director_tournament(p_owner_id, p_id, p_expected_revision, p_snapshot, p_delete);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('standalone:' || p_id::text, 0));
  -- Match mutations lock the match before the tournament; use the same order.
  select * into m from public.standalone_matches where tournament_id::text = p_id::text for update;
  select * into t from public.tournaments where id::text = p_id::text for update;
  if t.id is not null and t.owner_id is distinct from auth.uid() then
    raise exception 'Tournament is not available to this account.';
  end if;
  if t.id is not null and t.event_type <> 'STANDALONE_MATCH' then
    raise exception 'Tournament event type cannot be changed.';
  end if;
  if coalesce(t.sync_revision, 0) <> p_expected_revision then
    return jsonb_build_object('status', 'conflict', 'revision', coalesce(t.sync_revision, 0),
      'snapshot', t.sync_snapshot, 'deleted', t.sync_deleted_at is not null);
  end if;
  if p_delete then raise exception 'Standalone tournaments cannot be deleted through snapshot synchronization.'; end if;
  if t.sync_snapshot is not null then
    if p_snapshot ? 'standaloneDetails' or p_snapshot is distinct from t.sync_snapshot then
      raise exception 'Standalone scoring and details must be changed through match controls.';
    end if;
    return jsonb_build_object('status', 'saved', 'revision', t.sync_revision);
  end if;
  if m.tournament_id is null then
    details := p_snapshot->'standaloneDetails';
    perform public.validate_standalone_details(details);
  else
    if m.owner_id is distinct from auth.uid() then raise exception 'Tournament is not available to this account.'; end if;
    details := m.details;
  end if;
  snapshot := p_snapshot - 'standaloneDetails';
  p0 := snapshot->'players'->0;
  p1 := snapshot->'players'->1;
  match_data := snapshot->'matches'->0;
  if snapshot->>'format' is distinct from 'SINGLE_ELIMINATION'
    or snapshot->>'status' is distinct from 'READY'
    or snapshot->>'tableCount' is distinct from '1'
    or snapshot->'isTemplate' is distinct from 'false'::jsonb
    or snapshot->'bracketGenerated' is distinct from 'true'::jsonb
    or jsonb_typeof(snapshot->'players') is distinct from 'array'
    or jsonb_array_length(snapshot->'players') <> 2
    or jsonb_typeof(snapshot->'matches') is distinct from 'array'
    or jsonb_array_length(snapshot->'matches') <> 1
    or p0->>'id' is null or p1->>'id' is null or p0->>'id' = p1->>'id'
    or p0->>'displayName' is distinct from btrim(details->'players'->0->>'name')
    or p1->>'displayName' is distinct from btrim(details->'players'->1->>'name')
    or p0->>'seed' is distinct from '1' or p1->>'seed' is distinct from '2'
    or p0->>'wins' is distinct from '0' or p1->>'wins' is distinct from '0'
    or p0->>'losses' is distinct from '0' or p1->>'losses' is distinct from '0'
    or p0->'eliminated' is distinct from 'false'::jsonb or p1->'eliminated' is distinct from 'false'::jsonb
    or match_data->>'id' is null or match_data->>'id' = ''
    or match_data->>'round' is distinct from '1' or match_data->>'slot' is distinct from '0'
    or match_data->'entrants' is distinct from jsonb_build_array(p0->'id', p1->'id')
    or coalesce(match_data->>'state', '') not in ('PENDING', 'READY')
    or match_data->>'winnerId' is not null or match_data->>'loserId' is not null
    or coalesce(match_data->'result', 'null'::jsonb) <> 'null'::jsonb
    or snapshot->'tableAssignments' is distinct from jsonb_build_object('1', match_data->'id') then
    raise exception 'Invalid standalone two-player tournament snapshot.';
  end if;
  if t.id is null then
    perform public.create_standalone_match(p_id, p_id, details);
  end if;
  update public.tournaments set sync_snapshot = snapshot, updated_at = clock_timestamp()
    where id::text = p_id::text returning sync_revision into next_revision;
  -- Project existing legacy scores as well as a newly created initial score.
  update public.standalone_matches set score = score where tournament_id::text = p_id::text;
  select sync_revision into next_revision from public.tournaments where id::text = p_id::text;
  return jsonb_build_object('status', 'saved', 'revision', next_revision,
    'snapshot', (select sync_snapshot from public.tournaments where id::text = p_id::text));
end;
$$;
revoke all on function public.save_director_tournament(uuid, uuid, bigint, jsonb, boolean) from public, anon;
grant execute on function public.save_director_tournament(uuid, uuid, bigint, jsonb, boolean) to authenticated;

commit;
