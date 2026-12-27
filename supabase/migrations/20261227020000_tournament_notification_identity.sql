begin;

create table public.tournament_notification_credentials (
  credential_hash bytea primary key,
  tournament_id text not null,
  player_id text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > created_at)
);

alter table public.tournament_notification_credentials enable row level security;
revoke all on public.tournament_notification_credentials from public, anon, authenticated;

create unique index tournament_notification_one_live_credential
  on public.tournament_notification_credentials (tournament_id, player_id)
  where revoked_at is null;

create table public.tournament_notification_acknowledgments (
  credential_hash bytea primary key references public.tournament_notification_credentials(credential_hash) on delete cascade,
  match_id text not null,
  table_number text not null,
  acknowledged_at timestamptz not null default now()
);
alter table public.tournament_notification_acknowledgments enable row level security;
revoke all on public.tournament_notification_acknowledgments from public, anon, authenticated;

create function public.delete_tournament_notification_credentials()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.tournament_notification_credentials where tournament_id = old.id::text;
  return old;
end;
$$;
revoke all on function public.delete_tournament_notification_credentials() from public, anon, authenticated;
create trigger delete_tournament_notification_credentials after delete on public.tournaments
  for each row execute function public.delete_tournament_notification_credentials();

create function public.issue_tournament_notification_credential(p_tournament_id uuid, p_player_id text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  tournament public.tournaments%rowtype;
  credential text;
begin
  if auth.uid() is null or p_player_id is null or length(p_player_id) not between 1 and 100 then
    raise exception 'An authorized director and player are required.';
  end if;

  select * into tournament from public.tournaments where id::text = p_tournament_id::text for update;
  if not found or tournament.owner_id is distinct from auth.uid()
    or public.director_server_entitled(auth.uid(), 'tournament.basic') is not true
    or tournament.sync_deleted_at is not null or tournament.is_template is distinct from false
    or tournament.status::text is null or tournament.status::text = 'COMPLETED'
    or not exists (
      select 1 from jsonb_array_elements(
        case when jsonb_typeof(tournament.sync_snapshot->'players') = 'array'
          then tournament.sync_snapshot->'players' else '[]'::jsonb end
      ) player where player->>'id' = p_player_id
    ) then
    raise exception 'An active owned tournament and registered player are required.';
  end if;

  update public.tournament_notification_credentials set revoked_at = clock_timestamp()
    where tournament_id = p_tournament_id::text and player_id = p_player_id and revoked_at is null;
  credential := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.tournament_notification_credentials
    (credential_hash, tournament_id, player_id, expires_at)
    values (sha256(convert_to(credential, 'UTF8')), p_tournament_id::text, p_player_id, now() + interval '90 days');
  return credential;
end;
$$;
revoke all on function public.issue_tournament_notification_credential(uuid, text) from public, anon;
grant execute on function public.issue_tournament_notification_credential(uuid, text) to authenticated;

create function public.revoke_tournament_notification_credential(p_tournament_id uuid, p_player_id text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  tournament public.tournaments%rowtype;
begin
  select * into tournament from public.tournaments where id::text = p_tournament_id::text for update;
  if not found or auth.uid() is null or tournament.owner_id is distinct from auth.uid()
    or public.director_server_entitled(auth.uid(), 'tournament.basic') is not true then
    raise exception 'An authorized tournament director is required.';
  end if;
  update public.tournament_notification_credentials set revoked_at = clock_timestamp()
    where tournament_id = p_tournament_id::text and player_id = p_player_id and revoked_at is null;
end;
$$;
revoke all on function public.revoke_tournament_notification_credential(uuid, text) from public, anon;
grant execute on function public.revoke_tournament_notification_credential(uuid, text) to authenticated;

create function public.get_tournament_notification_status(p_credential text)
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
      'round', match_data->'round', 'stage', match_data->>'stage'
    ) end
  );
end;
$$;
revoke all on function public.get_tournament_notification_status(text) from public;
grant execute on function public.get_tournament_notification_status(text) to anon, authenticated;

create function public.acknowledge_tournament_notification(p_credential text, p_match_id text, p_table_number text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  tournament_id text;
  status jsonb;
begin
  if p_credential is null or p_credential !~ '^[0-9a-f]{64}$'
    or p_match_id is null or p_table_number is null
    or length(p_match_id) not between 1 and 100 or length(p_table_number) not between 1 and 100 then
    raise exception 'An active match assignment is required.';
  end if;
  select c.tournament_id into tournament_id from public.tournament_notification_credentials c
    where c.credential_hash = sha256(convert_to(p_credential, 'UTF8'));
  if not found then raise exception 'The participant link is invalid or expired.'; end if;
  perform 1 from public.tournaments t where t.id::text = tournament_id for update;
  if not found then raise exception 'The participant link is invalid or expired.'; end if;
  status := public.get_tournament_notification_status(p_credential);
  if status->'match'->>'id' is distinct from p_match_id
    or status->'match'->>'table' is distinct from p_table_number then
    raise exception 'The match assignment changed. Refresh your status before acknowledging.';
  end if;
  insert into public.tournament_notification_acknowledgments
    (credential_hash, match_id, table_number)
  values (sha256(convert_to(p_credential, 'UTF8')), p_match_id, p_table_number)
  on conflict (credential_hash) do update set
    match_id = excluded.match_id, table_number = excluded.table_number, acknowledged_at = now()
    where public.tournament_notification_acknowledgments.match_id is distinct from excluded.match_id
      or public.tournament_notification_acknowledgments.table_number is distinct from excluded.table_number;
end;
$$;
revoke all on function public.acknowledge_tournament_notification(text, text, text) from public;
grant execute on function public.acknowledge_tournament_notification(text, text, text) to anon, authenticated;

create function public.list_tournament_notification_acknowledgments(p_tournament_id uuid)
returns table(player_id text, match_id text, table_number text, acknowledged_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  tournament public.tournaments%rowtype;
begin
  select * into tournament from public.tournaments where id::text = p_tournament_id::text;
  if not found or auth.uid() is null or tournament.owner_id is distinct from auth.uid()
    or public.director_server_entitled(auth.uid(), 'tournament.basic') is not true then
    raise exception 'An authorized tournament director is required.';
  end if;
  if tournament.sync_deleted_at is not null or tournament.status::text <> 'ACTIVE'
    or tournament.sync_snapshot->>'status' <> 'ACTIVE'
    or jsonb_typeof(tournament.sync_snapshot->'matches') is distinct from 'array'
    or jsonb_typeof(tournament.sync_snapshot->'players') is distinct from 'array'
    or jsonb_typeof(tournament.sync_snapshot->'tableAssignments') is distinct from 'object' then
    return;
  end if;
  return query
    select c.player_id, a.match_id, a.table_number, a.acknowledged_at
    from public.tournament_notification_credentials c
    join public.tournament_notification_acknowledgments a on a.credential_hash = c.credential_hash
    where c.tournament_id = p_tournament_id::text and c.revoked_at is null and c.expires_at > now()
      and exists (select 1 from jsonb_array_elements(tournament.sync_snapshot->'players') p where p->>'id' = c.player_id)
      and (select count(*) from jsonb_array_elements(tournament.sync_snapshot->'matches') m
        where m->>'state' in ('READY', 'IN_PROGRESS') and jsonb_typeof(m->'entrants') = 'array'
          and jsonb_array_length(m->'entrants') = 2 and (m->'entrants') ? c.player_id) = 1
      and exists (select 1 from jsonb_array_elements(tournament.sync_snapshot->'matches') m
        where m->>'id' = a.match_id and m->>'state' in ('READY', 'IN_PROGRESS')
          and jsonb_typeof(m->'entrants') = 'array' and jsonb_array_length(m->'entrants') = 2
          and m->'entrants'->>0 is distinct from m->'entrants'->>1 and (m->'entrants') ? c.player_id
          and not exists (select 1 from jsonb_array_elements_text(
            case when jsonb_typeof(m->'sourceDependencies') = 'array'
              then m->'sourceDependencies' else '[]'::jsonb end) dependency
            where not (case when jsonb_typeof(m->'resolvedDependencies') = 'array'
              then m->'resolvedDependencies' else '[]'::jsonb end) ? dependency))
      and (select count(*) from jsonb_each_text(tournament.sync_snapshot->'tableAssignments') v where v.value = a.match_id) = 1
      and tournament.sync_snapshot->'tableAssignments'->>a.table_number = a.match_id;
end;
$$;
revoke all on function public.list_tournament_notification_acknowledgments(uuid) from public, anon;
grant execute on function public.list_tournament_notification_acknowledgments(uuid) to authenticated;

commit;
