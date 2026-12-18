-- Does not rewrite existing tournaments. Limits are applied to new registrations
-- and to new or changed payout position settings.
create index if not exists tournament_players_tournament_id_idx
  on public.tournament_players (tournament_id);

create or replace function public.tournament_participant_limit(customer_tier public.subscription_tier)
returns integer
language sql
immutable
set search_path = public, pg_temp
as $$
  select case customer_tier
    when 'BASIC' then 16
    when 'PRO' then 32
    when 'PRO_PLUS' then 48
    when 'VENUE' then 128
    else 16
  end;
$$;

create or replace function public.enforce_tournament_payout_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  owner_tier public.subscription_tier;
begin
  if new.payout_positions is null or new.payout_positions < 1 then
    raise exception 'Payout positions must be a positive whole number.';
  end if;
  if public.is_platform_admin_user() then
    return new;
  end if;
  select tier into owner_tier from public.profiles where id = new.owner_id and status = 'ACTIVE';
  if owner_tier is null then
    raise exception 'An active tournament owner is required.';
  end if;
  if owner_tier = 'VENUE' and new.payout_positions > 24 then
    raise exception 'Venue tournaments support at most 24 payout positions.';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_tournament_payout_limit on public.tournaments;
create trigger enforce_tournament_payout_limit
  before insert or update of payout_positions, owner_id on public.tournaments
  for each row execute function public.enforce_tournament_payout_limit();

create or replace function public.enforce_tournament_participant_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  tournament_owner uuid;
  owner_tier public.subscription_tier;
  participant_count bigint;
begin
  if tg_op = 'UPDATE' and new.tournament_id = old.tournament_id then
    return new;
  end if;

  -- The parent row lock serializes registrations, including concurrent inserts.
  select owner_id into tournament_owner
    from public.tournaments where id = new.tournament_id for update;
  if not found then
    raise exception 'Tournament not found.';
  end if;
  if public.is_platform_admin_user() then
    return new;
  end if;
  select tier into owner_tier from public.profiles where id = tournament_owner and status = 'ACTIVE';
  if owner_tier is null then
    raise exception 'An active tournament owner is required.';
  end if;
  select count(*) into participant_count from public.tournament_players where tournament_id = new.tournament_id;
  if participant_count >= public.tournament_participant_limit(owner_tier) then
    raise exception 'Tournament participant limit reached for % tier (%).',
      owner_tier, public.tournament_participant_limit(owner_tier);
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_tournament_participant_limit on public.tournament_players;
create trigger enforce_tournament_participant_limit
  before insert or update of tournament_id on public.tournament_players
  for each row execute function public.enforce_tournament_participant_limit();
