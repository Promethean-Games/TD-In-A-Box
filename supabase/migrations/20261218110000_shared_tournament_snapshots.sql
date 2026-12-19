begin;

alter table public.tournaments
  add column if not exists sync_snapshot jsonb,
  add column if not exists sync_revision bigint not null default 0,
  add column if not exists sync_deleted_at timestamptz;

create or replace function public.bump_tournament_sync_revision()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.sync_revision := old.sync_revision + 1;
  return new;
end;
$$;

drop trigger if exists bump_tournament_sync_revision on public.tournaments;
create trigger bump_tournament_sync_revision before update on public.tournaments
  for each row execute function public.bump_tournament_sync_revision();

create or replace function public.save_director_tournament(
  p_owner_id uuid, p_id uuid, p_expected_revision bigint, p_snapshot jsonb, p_delete boolean default false
)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  current_record public.tournaments%rowtype;
  next_revision bigint;
  resolved_venue uuid;
begin
  if auth.uid() is null or auth.uid() is distinct from p_owner_id
    or not public.director_server_entitled(auth.uid(), 'tournament.basic') then
    raise exception 'An active director account is required.';
  end if;
  if p_id is null or p_expected_revision is null or p_expected_revision < 0
    or jsonb_typeof(p_snapshot) <> 'object' or p_snapshot->>'id' is distinct from p_id::text
    or jsonb_typeof(p_snapshot->'players') <> 'array'
    or jsonb_typeof(p_snapshot->'matches') <> 'array' then
    raise exception 'Invalid tournament snapshot.';
  end if;

  select * into current_record from public.tournaments where id = p_id for update;
  if found then
    if current_record.owner_id is distinct from auth.uid() then
      raise exception 'Tournament is not available to this account.';
    end if;
    if current_record.sync_revision <> p_expected_revision then
      return jsonb_build_object('status', 'conflict', 'revision', current_record.sync_revision,
        'snapshot', current_record.sync_snapshot, 'deleted', current_record.sync_deleted_at is not null);
    end if;
  elsif p_expected_revision <> 0 then
    return jsonb_build_object('status', 'conflict', 'revision', 0, 'snapshot', null, 'deleted', true);
  end if;

  select id into resolved_venue from public.venues where id::text = p_snapshot->>'venueId';

  if current_record.id is null then
    if p_delete then
      return jsonb_build_object('status', 'saved', 'revision', 0);
    end if;
    insert into public.tournaments (
      id, owner_id, name, format, status, seeding_method, table_count, is_template,
      venue_id, entry_fee, green_fee, payout_positions, sync_snapshot, sync_revision
    ) values (
      p_id, auth.uid(), p_snapshot->>'name', p_snapshot->>'format', p_snapshot->>'status',
      p_snapshot->>'seedingMethod', (p_snapshot->>'tableCount')::integer,
      (p_snapshot->>'isTemplate')::boolean, resolved_venue,
      (p_snapshot->>'entryFee')::numeric, (p_snapshot->>'greenFee')::numeric,
      (p_snapshot->>'payoutPositions')::integer, p_snapshot, 1
    ) returning sync_revision into next_revision;
  else
    update public.tournaments set
      name = p_snapshot->>'name', format = p_snapshot->>'format', status = p_snapshot->>'status',
      seeding_method = p_snapshot->>'seedingMethod', table_count = (p_snapshot->>'tableCount')::integer,
      is_template = (p_snapshot->>'isTemplate')::boolean, venue_id = resolved_venue,
      entry_fee = (p_snapshot->>'entryFee')::numeric, green_fee = (p_snapshot->>'greenFee')::numeric,
      payout_positions = (p_snapshot->>'payoutPositions')::integer,
      sync_snapshot = p_snapshot, sync_deleted_at = case when p_delete then now() else null end,
      updated_at = now()
    where id = p_id returning sync_revision into next_revision;
  end if;

  delete from public.tournament_players where tournament_id = p_id;
  if not p_delete then
    insert into public.tournament_players (id, tournament_id, display_name, seed, wins, losses, eliminated)
    select (player->>'id')::uuid, p_id, player->>'displayName', (player->>'seed')::integer,
      (player->>'wins')::integer, (player->>'losses')::integer, (player->>'eliminated')::boolean
    from jsonb_array_elements(p_snapshot->'players') as player;
  end if;
  return jsonb_build_object('status', 'saved', 'revision', next_revision);
end;
$$;

revoke all on function public.save_director_tournament(uuid, uuid, bigint, jsonb, boolean) from public, anon;
grant execute on function public.save_director_tournament(uuid, uuid, bigint, jsonb, boolean) to authenticated;

commit;
