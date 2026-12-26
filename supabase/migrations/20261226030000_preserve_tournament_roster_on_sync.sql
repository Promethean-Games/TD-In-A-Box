begin;

do $verify_capacity$
declare
  table_oid regclass := to_regclass('public.tournament_players');
  trigger_function regprocedure := to_regprocedure('public.enforce_tournament_participant_limit()');
  limit_function regprocedure := to_regprocedure('public.tournament_participant_limit(public.subscription_tier)');
begin
  if table_oid is null or trigger_function is null or limit_function is null
    or not exists (
      select 1 from pg_trigger t where t.tgrelid = table_oid
        and t.tgname = 'enforce_tournament_participant_limit' and not t.tgisinternal
        and t.tgfoid = trigger_function and t.tgenabled in ('O', 'A')
        and t.tgtype = 23 and t.tgqual is null and t.tgnargs = 0
        and t.tgattr::text = (select attnum::text from pg_attribute
          where attrelid = table_oid and attname = 'tournament_id' and not attisdropped)
    ) then
    raise exception 'Expected tournament registration limit function or trigger is missing or incompatible';
  end if;
  if public.tournament_participant_limit('BASIC') is distinct from 16
    or public.tournament_participant_limit('PRO') is distinct from 32
    or public.tournament_participant_limit('PRO_PLUS') is distinct from 48
    or coalesce(public.tournament_participant_limit('VENUE') not in (100, 128), true) then
    raise exception 'Unexpected tournament participant limits; review before migration';
  end if;
end;
$verify_capacity$;

create or replace function public.tournament_participant_limit(customer_tier public.subscription_tier)
returns integer language sql immutable set search_path = public, pg_temp as $$
  select case customer_tier
    when 'BASIC' then 16
    when 'PRO' then 32
    when 'PRO_PLUS' then 48
    when 'VENUE' then 128
    else 16
  end;
$$;

-- A snapshot update must not re-register unchanged players after a tier change.
-- Refuse to alter an unfamiliar production function.
do $migration$
declare
  target regprocedure := to_regprocedure('public.save_standard_director_tournament(uuid,uuid,bigint,jsonb,boolean)');
  definition text;
  original text := $original$
  delete from public.tournament_players where tournament_id = p_id;
  if not p_delete then
    insert into public.tournament_players (id, tournament_id, display_name, seed, wins, losses, eliminated)
    select (player->>'id')::uuid, p_id, player->>'displayName', (player->>'seed')::integer,
      (player->>'wins')::integer, (player->>'losses')::integer, (player->>'eliminated')::boolean
    from jsonb_array_elements(p_snapshot->'players') as player;
  end if;
$original$;
  replacement text := $replacement$
  if p_delete then
    delete from public.tournament_players where tournament_id = p_id;
  else
    if exists (
      select 1 from jsonb_array_elements(p_snapshot->'players') as player
      group by (player->>'id')::uuid having (player->>'id')::uuid is null or count(*) > 1
    ) then
      raise exception 'Tournament player IDs must be present and unique.';
    end if;

    update public.tournament_players tp set
      display_name = player->>'displayName', seed = (player->>'seed')::integer,
      wins = (player->>'wins')::integer, losses = (player->>'losses')::integer,
      eliminated = (player->>'eliminated')::boolean
    from jsonb_array_elements(p_snapshot->'players') as player
    where tp.tournament_id = p_id and tp.id = (player->>'id')::uuid;

    delete from public.tournament_players tp where tp.tournament_id = p_id and not exists (
      select 1 from jsonb_array_elements(p_snapshot->'players') as player
      where (player->>'id')::uuid = tp.id
    );

    insert into public.tournament_players (id, tournament_id, display_name, seed, wins, losses, eliminated)
    select (player->>'id')::uuid, p_id, player->>'displayName', (player->>'seed')::integer,
      (player->>'wins')::integer, (player->>'losses')::integer, (player->>'eliminated')::boolean
    from jsonb_array_elements(p_snapshot->'players') as player
    where not exists (
      select 1 from public.tournament_players tp
      where tp.tournament_id = p_id and tp.id = (player->>'id')::uuid
    );
  end if;
$replacement$;
begin
  if target is null then
    raise exception 'Expected standard tournament snapshot function is missing';
  end if;
  definition := replace(pg_get_functiondef(target), E'\r\n', E'\n');
  original := replace(original, E'\r\n', E'\n');
  replacement := replace(replacement, E'\r\n', E'\n');
  if strpos(definition, original) = 0
    or strpos(replace(definition, original, ''), original) <> 0 then
    raise exception 'Unexpected standard tournament snapshot function; review before migration';
  end if;
  execute replace(definition, original, replacement);
end;
$migration$;

commit;
