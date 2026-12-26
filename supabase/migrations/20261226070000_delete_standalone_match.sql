begin;

create function public.delete_director_standalone_match(p_id uuid, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  tournament public.tournaments%rowtype;
  next_revision bigint;
begin
  if auth.uid() is null or not public.director_server_entitled(auth.uid(), 'tournament.basic') then
    raise exception 'An active director account is required.';
  end if;
  if p_id is null or p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'Invalid standalone deletion request.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('tdtv-identity-registry', 0));
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('standalone:' || p_id::text, 0));
  perform 1 from public.standalone_matches where tournament_id = p_id for update;
  select * into tournament from public.tournaments where id = p_id for update;
  if not found then
    return jsonb_build_object('status', 'saved', 'revision', 0, 'deleted', true);
  end if;
  if tournament.owner_id is distinct from auth.uid() or tournament.event_type <> 'STANDALONE_MATCH' then
    raise exception 'Standalone match is not available to this account.';
  end if;
  if tournament.sync_deleted_at is not null then
    return jsonb_build_object('status', 'saved', 'revision', tournament.sync_revision, 'deleted', true);
  end if;
  if tournament.sync_revision <> p_expected_revision then
    return jsonb_build_object('status', 'conflict', 'revision', tournament.sync_revision,
      'snapshot', tournament.sync_snapshot, 'deleted', false);
  end if;
  if exists (select 1 from public.tdtv_broadcasts
      where owner_id = auth.uid() and tournament_id = p_id::text
        and status not in ('ENDED', 'CANCELLED')) then
    raise exception 'End or cancel the standalone broadcast before deleting this match.';
  end if;
  update public.tournaments set sync_deleted_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = p_id returning sync_revision into next_revision;
  return jsonb_build_object('status', 'saved', 'revision', next_revision, 'deleted', true);
end;
$$;
revoke all on function public.delete_director_standalone_match(uuid, bigint) from public, anon, authenticated;
grant execute on function public.delete_director_standalone_match(uuid, bigint) to authenticated;

do $$
declare target regprocedure; definition text; old_text text; new_text text;
begin
  for target, old_text, new_text in
    select * from (values
      ('public.get_my_open_standalone_matches()'::regprocedure,
        'where m.owner_id = auth.uid() and (m.status',
        'where m.owner_id = auth.uid() and exists (select 1 from public.tournaments t where t.id = m.tournament_id and t.sync_deleted_at is null) and (m.status'),
      ('public.get_standalone_match_history()'::regprocedure,
        'where m.owner_id = auth.uid() and m.status',
        'where m.owner_id = auth.uid() and exists (select 1 from public.tournaments t where t.id = m.tournament_id and t.sync_deleted_at is null) and m.status'),
      ('public.get_standalone_match(uuid)'::regprocedure,
        'where m.tournament_id::text = p_tournament_id::text and m.owner_id = auth.uid();',
        'where m.tournament_id::text = p_tournament_id::text and m.owner_id = auth.uid() and exists (select 1 from public.tournaments t where t.id = m.tournament_id and t.sync_deleted_at is null);'),
      ('public.mutate_standalone_match(uuid,uuid,bigint,jsonb)'::regprocedure,
        'if not found then raise exception ''Match not found for the signed-in director.''; end if;',
        'if not found or not exists (select 1 from public.tournaments t where t.id = m.tournament_id and t.sync_deleted_at is null) then raise exception ''Match not found for the signed-in director.''; end if;')
    ) as patches(target, old_text, new_text)
  loop
    select pg_get_functiondef(target) into definition;
    if strpos(definition, old_text) = 0 or strpos(replace(definition, old_text, ''), old_text) <> 0 then
      raise exception 'Unexpected standalone function definition: %', target;
    end if;
    execute replace(definition, old_text, new_text);
  end loop;
end $$;

create function public.guard_deleted_standalone_broadcast()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status not in ('ENDED', 'CANCELLED') and exists (
    select 1 from public.tournaments t where t.id::text = new.tournament_id
      and t.event_type = 'STANDALONE_MATCH' and t.sync_deleted_at is not null
  ) then
    raise exception 'This standalone match has been deleted and cannot be broadcast.';
  end if;
  return new;
end;
$$;
create trigger guard_deleted_standalone_broadcast
  before insert or update of tournament_id, owner_id, status on public.tdtv_broadcasts
  for each row execute function public.guard_deleted_standalone_broadcast();
revoke all on function public.guard_deleted_standalone_broadcast() from public, anon, authenticated;

commit;
