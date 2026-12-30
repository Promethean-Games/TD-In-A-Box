-- Account-based tournament registration. Forward-only and additive: no existing table,
-- function, trigger or record is changed.
begin;

create table public.participant_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null check (length(btrim(first_name)) between 1 and 32),
  last_name text not null check (length(btrim(last_name)) between 1 and 64),
  city text check (length(city) <= 80),
  state text check (length(state) <= 40),
  zip text check (zip ~ '^[A-Za-z0-9 -]{3,12}$'),
  avatar_path text check (length(avatar_path) <= 200),
  updated_at timestamptz not null default now()
);

create table public.director_public_slugs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$')
);

create table public.tournament_listings (
  tournament_id text primary key,
  join_code text not null unique check (join_code ~ '^[0-9A-F]{8}$'),
  listed boolean not null default false,
  registration_state text not null default 'NOT_OPEN' check (registration_state in ('NOT_OPEN', 'OPEN', 'CLOSED')),
  requires_approval boolean not null default true,
  waitlist_enabled boolean not null default true,
  opens_at timestamptz,
  start_at timestamptz,
  rules text check (length(rules) <= 4000),
  canceled_at timestamptz
);

create table public.tournament_registrations (
  id uuid primary key default gen_random_uuid(),
  tournament_id text not null,
  user_id uuid references auth.users(id) on delete set null,
  player_id text not null,
  display_name text not null check (length(btrim(display_name)) between 1 and 100),
  status text not null check (status in ('PENDING', 'CONFIRMED', 'WAITLISTED', 'DECLINED', 'WITHDRAWN', 'REMOVED')),
  payment_status text not null default 'UNPAID' check (payment_status in ('UNPAID', 'PAID', 'WAIVED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tournament_id, user_id),
  unique (tournament_id, player_id)
);
create index tournament_registrations_user_idx on public.tournament_registrations(user_id);

create table public.tournament_account_link_requests (
  id uuid primary key default gen_random_uuid(),
  tournament_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  claimed_name text not null check (length(btrim(claimed_name)) between 1 and 100),
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'DECLINED')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index tournament_link_requests_pending_idx
  on public.tournament_account_link_requests(tournament_id, user_id) where status = 'PENDING';

create table public.participant_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('venue', 'director')),
  slug text not null check (length(slug) <= 120),
  primary key (user_id, kind, slug)
);

-- tournament_id takes the installed type of tournaments.id (text in upgraded projects, uuid in new ones).
do $$
declare id_type text; item text;
begin
  select format_type(a.atttypid, a.atttypmod) into id_type from pg_attribute a
    where a.attrelid = 'public.tournaments'::regclass and a.attname = 'id' and not a.attisdropped;
  foreach item in array array['tournament_listings', 'tournament_registrations', 'tournament_account_link_requests'] loop
    execute format('alter table public.%I alter column tournament_id type %s using tournament_id::%s, '
      || 'add foreign key (tournament_id) references public.tournaments(id) on delete cascade', item, id_type, id_type);
  end loop;
end;
$$;

-- All access goes through the security-definer functions below.
alter table public.participant_profiles enable row level security;
alter table public.director_public_slugs enable row level security;
alter table public.tournament_listings enable row level security;
alter table public.tournament_registrations enable row level security;
alter table public.tournament_account_link_requests enable row level security;
alter table public.participant_favorites enable row level security;
revoke all on public.participant_profiles, public.director_public_slugs, public.tournament_listings,
  public.tournament_registrations, public.tournament_account_link_requests, public.participant_favorites
  from public, anon, authenticated;

create function public.require_participant()
returns uuid language plpgsql stable security definer set search_path = public, pg_temp as $$
declare caller uuid := auth.uid();
begin
  if caller is null or not exists (select 1 from public.profiles where id = caller and status = 'ACTIVE') then
    raise exception 'Sign in to continue.';
  end if;
  return caller;
end;
$$;

create function public.require_tournament_director(p_tournament_id public.tournaments.id%type)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not exists (select 1 from public.tournaments t where t.id = p_tournament_id
      and t.owner_id = auth.uid() and t.sync_deleted_at is null and not t.is_template
      and coalesce(t.sync_snapshot->>'eventType', 'STANDARD') <> 'STANDALONE_MATCH')
    or not public.director_server_entitled(auth.uid(), 'tournament.basic') then
    raise exception 'You are not authorized to manage this tournament.';
  end if;
end;
$$;

create function public.tournament_roster(p_snapshot jsonb)
returns table(player_id text, display_name text) language sql immutable set search_path = public, pg_temp as $$
  select p->>'id', p->>'displayName'
  from jsonb_array_elements(case when jsonb_typeof(p_snapshot->'players') = 'array'
    then p_snapshot->'players' else '[]'::jsonb end) p
$$;

create function public.tournament_matches(p_snapshot jsonb)
returns setof jsonb language sql immutable set search_path = public, pg_temp as $$
  select m from jsonb_array_elements(case when jsonb_typeof(p_snapshot->'matches') = 'array'
    then p_snapshot->'matches' else '[]'::jsonb end) m
$$;

create function public.tournament_match_race(p_snapshot jsonb, p_match jsonb)
returns text language sql immutable set search_path = public, pg_temp as $$
  select p_snapshot->>(
    case when p_match->>'stage' = 'LOSERS' then 'losersRaceTo' else 'winnersRaceTo' end ||
    case when p_snapshot->>'format' = 'MODIFIED_ELIMINATION'
      and coalesce(p_match->>'round', '') ~ '^[0-9]{1,4}$'
      and coalesce(p_snapshot->>'raceShiftStartRound', '') ~ '^[0-9]{1,4}$'
      and (p_match->>'round')::integer >= (p_snapshot->>'raceShiftStartRound')::integer
    then 'AfterShift' else '' end)
$$;

create function public.tournament_capacity(p_tournament_id public.tournaments.id%type)
returns integer language sql stable security definer set search_path = public, pg_temp as $$
  select case when p.role = 'PLATFORM_ADMIN' then 128
    else public.tournament_participant_limit(coalesce(p.tier, 'BASIC')) end
  from public.tournaments t left join public.profiles p on p.id = t.owner_id where t.id = p_tournament_id
$$;

-- Pending and confirmed registrations plus manually entered roster players hold spots.
create function public.tournament_occupancy(p_tournament_id public.tournaments.id%type)
returns integer language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::integer from (
    select r.player_id from public.tournament_registrations r
      where r.tournament_id = p_tournament_id and r.status in ('PENDING', 'CONFIRMED')
    union
    select p.player_id from public.tournaments t cross join lateral public.tournament_roster(t.sync_snapshot) p
      where t.id = p_tournament_id and not exists (select 1 from public.tournament_registrations r
        where r.tournament_id = p_tournament_id and r.player_id = p.player_id)
  ) spots
$$;

create function public.tournament_public_state(p_tournament_id public.tournaments.id%type)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when l.canceled_at is not null or t.sync_deleted_at is not null then 'CANCELED'
    when coalesce(t.sync_snapshot->>'status', t.status::text) = 'COMPLETED' then 'COMPLETED'
    when coalesce(t.sync_snapshot->>'status', t.status::text) = 'ACTIVE' then 'IN_PROGRESS'
    when l.registration_state = 'CLOSED' or coalesce(t.sync_snapshot->>'bracketGenerated', 'false') = 'true' then 'CLOSED'
    when l.registration_state = 'NOT_OPEN' and (l.opens_at is null or l.opens_at > now()) then 'ADVANCE'
    when public.tournament_occupancy(t.id) >= public.tournament_capacity(t.id)
      then case when l.waitlist_enabled then 'WAITLIST' else 'FULL' end
    else 'OPEN' end
  from public.tournaments t join public.tournament_listings l on l.tournament_id = t.id
  where t.id = p_tournament_id
$$;

revoke all on function public.require_participant(), public.require_tournament_director(public.tournaments.id%type),
  public.tournament_roster(jsonb), public.tournament_matches(jsonb), public.tournament_match_race(jsonb, jsonb),
  public.tournament_capacity(public.tournaments.id%type), public.tournament_occupancy(public.tournaments.id%type), public.tournament_public_state(public.tournaments.id%type)
  from public, anon, authenticated;

-- Public projection. It never includes registrant identities, payment or account identifiers.
create function public.tournament_public_card(p_tournament_id public.tournaments.id%type)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'code', l.join_code,
    'name', coalesce(t.sync_snapshot->>'name', to_jsonb(t)->>'name', 'Tournament'),
    'venueName', coalesce(v.name, t.sync_snapshot->>'venueName'),
    'venueSlug', v.slug,
    'city', t.sync_snapshot->>'city',
    'state', t.sync_snapshot->>'state',
    'date', t.sync_snapshot->>'date',
    'startAt', l.start_at,
    'opensAt', l.opens_at,
    'entryFee', t.sync_snapshot->'entryFee',
    'game', t.sync_snapshot->>'gameFormat',
    'format', t.sync_snapshot->>'format',
    'winnersRaceTo', t.sync_snapshot->'winnersRaceTo',
    'losersRaceTo', t.sync_snapshot->'losersRaceTo',
    'registered', public.tournament_occupancy(t.id),
    'capacity', public.tournament_capacity(t.id),
    'registrationState', public.tournament_public_state(t.id),
    'directorName', coalesce(nullif(p.username, ''), nullif(split_part(p.name, '@', 1), '')),
    'directorSlug', s.slug,
    'rules', l.rules,
    'bracketAvailable', coalesce(t.sync_snapshot->>'bracketGenerated', 'false') = 'true',
    'liveChannelId', (select b.channel_id from public.tdtv_broadcasts b
      where b.tournament_id = t.id::text and b.status = 'LIVE'
        and b.heartbeat_at >= now() - interval '90 seconds' limit 1)
  )
  from public.tournaments t
  join public.tournament_listings l on l.tournament_id = t.id
  left join public.venues v on v.id::text = to_jsonb(t)->>'venue_id'
  left join public.profiles p on p.id = t.owner_id
  left join public.director_public_slugs s on s.user_id = t.owner_id
  where t.id = p_tournament_id
$$;
revoke all on function public.tournament_public_card(public.tournaments.id%type) from public, anon, authenticated;

create function public.visible_tournament_id(p_code text)
returns public.tournaments.id%type language sql stable security definer set search_path = public, pg_temp as $$
  select t.id from public.tournament_listings l join public.tournaments t on t.id = l.tournament_id
  where l.join_code = upper(p_code) and not t.is_template
    and (l.listed or t.owner_id = auth.uid() or exists (select 1 from public.tournament_registrations r
      where r.tournament_id = t.id and r.user_id = auth.uid()))
$$;
revoke all on function public.visible_tournament_id(text) from public, anon, authenticated;

create function public.get_public_tournament(p_code text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select public.tournament_public_card(public.visible_tournament_id(p_code))
$$;

create function public.get_public_tournament_bracket(p_code text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', player_id, 'name', display_name))
      from public.tournament_roster(t.sync_snapshot)), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(jsonb_build_object('id', m->>'id', 'round', m->'round', 'slot', m->'slot',
      'stage', m->>'stage', 'state', m->>'state', 'entrants', m->'entrants', 'winnerId', m->>'winnerId',
      'score', m->'result'->>'score'))
      from public.tournament_matches(t.sync_snapshot) m), '[]'::jsonb),
    'tables', coalesce(t.sync_snapshot->'tableAssignments', '{}'::jsonb))
  from public.tournaments t where t.id = public.visible_tournament_id(p_code) and t.sync_deleted_at is null
$$;

create function public.list_public_tournaments(p_kind text, p_slug text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare venue record; director uuid; heading text;
begin
  if p_kind = 'venue' then
    select id, name into venue from public.venues where slug = p_slug and status = 'ACTIVE';
    if not found then return null; end if;
    heading := venue.name;
  elsif p_kind = 'director' then
    select s.user_id, coalesce(nullif(p.username, ''), p.name) into director, heading
      from public.director_public_slugs s join public.profiles p on p.id = s.user_id
      where s.slug = p_slug and p.status = 'ACTIVE';
    if director is null then return null; end if;
  else return null;
  end if;
  return jsonb_build_object('name', heading, 'tournaments', coalesce((
    select jsonb_agg(public.tournament_public_card(x.id) order by x.starts) from (
      select t.id, coalesce(l.start_at::text, t.sync_snapshot->>'date') starts
      from public.tournaments t join public.tournament_listings l on l.tournament_id = t.id
      where l.listed and l.canceled_at is null and t.sync_deleted_at is null and not t.is_template
        and coalesce(t.sync_snapshot->>'status', t.status::text) <> 'COMPLETED'
        and ((p_kind = 'venue' and to_jsonb(t)->>'venue_id' = venue.id::text) or (p_kind = 'director' and t.owner_id = director))
      order by 2 limit 50) x), '[]'::jsonb));
end;
$$;

create function public.get_my_participant_profile()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant(); result jsonb;
begin
  select jsonb_build_object('firstName', first_name, 'lastName', last_name, 'city', city, 'state', state,
    'zip', zip, 'avatarPath', avatar_path, 'saved', true) into result
    from public.participant_profiles where user_id = caller;
  if result is not null then return result; end if;
  -- Prefill from the account's existing viewer or player profile.
  select jsonb_build_object('firstName', coalesce(v.first_name, pp.first_name, ''),
    'lastName', coalesce(v.last_name, pp.last_name, ''), 'saved', false) into result
    from public.profiles p
    left join public.viewer_profiles v on v.user_id = p.id
    left join public.player_profiles pp on pp.user_id = p.id
    where p.id = caller;
  return result;
end;
$$;

create function public.save_my_participant_profile(p_first text, p_last text, p_city text default null,
  p_state text default null, p_zip text default null, p_avatar_path text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant();
begin
  if p_avatar_path is not null and p_avatar_path not like caller::text || '/%' then
    raise exception 'Invalid profile photo.';
  end if;
  insert into public.participant_profiles(user_id, first_name, last_name, city, state, zip, avatar_path)
  values (caller, btrim(p_first), btrim(p_last), nullif(btrim(p_city), ''), nullif(btrim(p_state), ''),
    nullif(btrim(p_zip), ''), p_avatar_path)
  on conflict (user_id) do update set first_name = excluded.first_name, last_name = excluded.last_name,
    city = excluded.city, state = excluded.state, zip = excluded.zip,
    avatar_path = coalesce(excluded.avatar_path, participant_profiles.avatar_path), updated_at = now();
end;
$$;

create function public.register_for_tournament(p_code text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  caller uuid := public.require_participant();
  listing public.tournament_listings%rowtype;
  existing public.tournament_registrations%rowtype;
  profile public.participant_profiles%rowtype;
  state text;
  next_status text;
begin
  -- The listing row lock serializes capacity checks.
  select * into listing from public.tournament_listings where join_code = upper(p_code) for update;
  if not found or not listing.listed then raise exception 'Tournament not found.'; end if;
  select * into existing from public.tournament_registrations
    where tournament_id = listing.tournament_id and user_id = caller;
  if found then
    if existing.status in ('PENDING', 'CONFIRMED', 'WAITLISTED') then return existing.status; end if;
    if existing.status <> 'WITHDRAWN' then raise exception 'Please contact the tournament director to register.'; end if;
  end if;
  select * into profile from public.participant_profiles where user_id = caller;
  if not found then raise exception 'Add your first and last name before joining.'; end if;
  if (select count(*) from public.tournament_registrations
      where user_id = caller and updated_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many registrations. Please try again later.';
  end if;
  state := public.tournament_public_state(listing.tournament_id);
  if state not in ('OPEN', 'WAITLIST') then
    raise exception '%', case state when 'FULL' then 'This tournament is full.'
      else 'Registration is not open for this tournament.' end;
  end if;
  next_status := case when state = 'WAITLIST' then 'WAITLISTED'
    when listing.requires_approval then 'PENDING' else 'CONFIRMED' end;
  insert into public.tournament_registrations(tournament_id, user_id, player_id, display_name, status)
  values (listing.tournament_id, caller, gen_random_uuid()::text,
    btrim(profile.first_name || ' ' || profile.last_name), next_status)
  on conflict (tournament_id, user_id) do update set status = excluded.status,
    display_name = excluded.display_name, updated_at = now();
  return next_status;
end;
$$;

create function public.withdraw_registration(p_code text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant(); tid public.tournaments.id%type := public.visible_tournament_id(p_code);
begin
  perform 1 from public.tournament_listings where tournament_id = tid for update;
  if public.tournament_public_state(tid) in ('IN_PROGRESS', 'COMPLETED')
    or exists (select 1 from public.tournaments where id = tid and sync_snapshot->>'bracketGenerated' = 'true') then
    raise exception 'The bracket has been drawn. Ask the director to make changes.';
  end if;
  update public.tournament_registrations set status = 'WITHDRAWN', updated_at = now()
    where tournament_id = tid and user_id = caller and status in ('PENDING', 'CONFIRMED', 'WAITLISTED');
  if not found then raise exception 'You do not have a registration to withdraw.'; end if;
end;
$$;

create function public.request_account_link(p_code text, p_name text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant(); tid public.tournaments.id%type := public.visible_tournament_id(p_code);
begin
  if tid is null then raise exception 'Tournament not found.'; end if;
  if (select count(*) from public.tournament_account_link_requests
      where user_id = caller and tournament_id = tid) >= 3 then
    raise exception 'Please speak to the tournament director about linking your entry.';
  end if;
  insert into public.tournament_account_link_requests(tournament_id, user_id, claimed_name)
    values (tid, caller, btrim(p_name))
    on conflict (tournament_id, user_id) where status = 'PENDING' do nothing;
end;
$$;

create function public.ensure_tournament_listing(p_tournament_id public.tournaments.id%type)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare base text; candidate text; listing public.tournament_listings%rowtype; venue_slug text; director_slug text;
begin
  perform public.require_tournament_director(p_tournament_id);
  insert into public.tournament_listings(tournament_id, join_code)
    values (p_tournament_id, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)))
    on conflict (tournament_id) do nothing;
  if not exists (select 1 from public.director_public_slugs where user_id = auth.uid()) then
    select btrim(regexp_replace(lower(coalesce(nullif(username, ''), 'director')), '[^a-z0-9]+', '-', 'g'), '-')
      into base from public.profiles where id = auth.uid();
    base := case when length(coalesce(base, '')) < 2 then 'director' else substr(base, 1, 40) end;
    candidate := base;
    while exists (select 1 from public.director_public_slugs where slug = candidate) loop
      candidate := base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
    end loop;
    insert into public.director_public_slugs(user_id, slug) values (auth.uid(), candidate)
      on conflict (user_id) do nothing;
  end if;
  select * into listing from public.tournament_listings where tournament_id = p_tournament_id;
  select s.slug into director_slug from public.director_public_slugs s where s.user_id = auth.uid();
  select v.slug into venue_slug from public.tournaments t join public.venues v on v.id::text = to_jsonb(t)->>'venue_id'
    where t.id = p_tournament_id;
  return jsonb_build_object('code', listing.join_code, 'listed', listing.listed,
    'registrationState', listing.registration_state, 'requiresApproval', listing.requires_approval,
    'waitlistEnabled', listing.waitlist_enabled, 'opensAt', listing.opens_at, 'startAt', listing.start_at,
    'rules', listing.rules, 'canceled', listing.canceled_at is not null,
    'directorSlug', director_slug, 'venueSlug', venue_slug);
end;
$$;

create function public.update_tournament_listing(p_tournament_id public.tournaments.id%type, p_settings jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.require_tournament_director(p_tournament_id);
  update public.tournament_listings set
    listed = coalesce((p_settings->>'listed')::boolean, listed),
    registration_state = coalesce(p_settings->>'registrationState', registration_state),
    requires_approval = coalesce((p_settings->>'requiresApproval')::boolean, requires_approval),
    waitlist_enabled = coalesce((p_settings->>'waitlistEnabled')::boolean, waitlist_enabled),
    opens_at = case when p_settings ? 'opensAt' then nullif(p_settings->>'opensAt', '')::timestamptz else opens_at end,
    start_at = case when p_settings ? 'startAt' then nullif(p_settings->>'startAt', '')::timestamptz else start_at end,
    rules = case when p_settings ? 'rules' then nullif(btrim(p_settings->>'rules'), '') else rules end,
    canceled_at = case when (p_settings->>'canceled')::boolean then coalesce(canceled_at, now())
      when not (p_settings->>'canceled')::boolean then null else canceled_at end
  where tournament_id = p_tournament_id;
  if not found then raise exception 'Set up registration first.'; end if;
end;
$$;

create function public.director_update_registration(p_tournament_id public.tournaments.id%type, p_player_id text, p_action text,
  p_name text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  entry public.tournament_registrations%rowtype;
  roster_name text;
  snapshot jsonb;
  drawn boolean;
begin
  perform public.require_tournament_director(p_tournament_id);
  if p_action not in ('add', 'approve', 'decline', 'remove', 'paid', 'unpaid', 'waived') then
    raise exception 'Unknown roster action.';
  end if;
  perform 1 from public.tournament_listings where tournament_id = p_tournament_id for update;
  if not found then raise exception 'Set up registration first.'; end if;
  select sync_snapshot into snapshot from public.tournaments where id = p_tournament_id;
  drawn := coalesce(snapshot->>'bracketGenerated', 'false') = 'true'
    or coalesce(snapshot->>'status', '') in ('ACTIVE', 'COMPLETED');
  if p_action = 'add' then
    if public.tournament_occupancy(p_tournament_id) >= public.tournament_capacity(p_tournament_id) then
      raise exception 'This tournament is full.';
    end if;
    insert into public.tournament_registrations(tournament_id, player_id, display_name, status)
      values (p_tournament_id, gen_random_uuid()::text, btrim(p_name), 'CONFIRMED');
    return;
  end if;
  select * into entry from public.tournament_registrations
    where tournament_id = p_tournament_id and player_id = p_player_id;
  if not found then
    select display_name into roster_name from public.tournament_roster(snapshot) where player_id = p_player_id;
    if roster_name is null then raise exception 'Participant not found.'; end if;
    insert into public.tournament_registrations(tournament_id, player_id, display_name, status)
      values (p_tournament_id, p_player_id, roster_name, 'CONFIRMED') returning * into entry;
  end if;
  if p_action in ('paid', 'unpaid', 'waived') then
    update public.tournament_registrations set payment_status = upper(p_action), updated_at = now() where id = entry.id;
    return;
  end if;
  if p_action = 'approve' then
    if entry.status = 'CONFIRMED' then return; end if;
    if entry.status <> 'PENDING'
      and public.tournament_occupancy(p_tournament_id) >= public.tournament_capacity(p_tournament_id) then
      raise exception 'This tournament is full.';
    end if;
  elsif drawn then
    raise exception 'The bracket has been drawn. Existing bracket positions are preserved.';
  end if;
  update public.tournament_registrations set
    status = case p_action when 'approve' then 'CONFIRMED' when 'decline' then 'DECLINED' else 'REMOVED' end,
    updated_at = now() where id = entry.id;
end;
$$;

create function public.resolve_account_link(p_request_id uuid, p_approve boolean, p_player_id text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  request public.tournament_account_link_requests%rowtype;
  target public.tournament_registrations%rowtype;
  own public.tournament_registrations%rowtype;
  snapshot jsonb;
  roster_name text;
begin
  select * into request from public.tournament_account_link_requests where id = p_request_id for update;
  if not found or request.status <> 'PENDING' then raise exception 'This request is no longer pending.'; end if;
  perform public.require_tournament_director(request.tournament_id);
  if p_approve then
    perform 1 from public.tournament_listings where tournament_id = request.tournament_id for update;
    select sync_snapshot into snapshot from public.tournaments where id = request.tournament_id;
    select * into target from public.tournament_registrations
      where tournament_id = request.tournament_id and player_id = p_player_id;
    select display_name into roster_name from public.tournament_roster(snapshot) where player_id = p_player_id;
    if target.id is null and roster_name is null then raise exception 'Choose a roster entry to link.'; end if;
    if target.user_id is not null and target.user_id <> request.user_id then
      raise exception 'That entry is already linked to another account.';
    end if;
    select * into own from public.tournament_registrations
      where tournament_id = request.tournament_id and user_id = request.user_id;
    if own.id is not null and own.player_id <> p_player_id then
      if exists (select 1 from public.tournament_roster(snapshot) where player_id = own.player_id) then
        raise exception 'This account already has its own roster entry.';
      end if;
      delete from public.tournament_registrations where id = own.id;
    end if;
    if target.id is null then
      insert into public.tournament_registrations(tournament_id, user_id, player_id, display_name, status, payment_status)
        values (request.tournament_id, request.user_id, p_player_id, roster_name, 'CONFIRMED',
          coalesce(own.payment_status, 'UNPAID'));
    else
      update public.tournament_registrations set user_id = request.user_id, status = 'CONFIRMED',
        payment_status = case when payment_status = 'UNPAID' then coalesce(own.payment_status, 'UNPAID')
          else payment_status end, updated_at = now() where id = target.id;
    end if;
  end if;
  update public.tournament_account_link_requests
    set status = case when p_approve then 'APPROVED' else 'DECLINED' end, resolved_at = now() where id = p_request_id;
end;
$$;

create function public.set_participant_favorite(p_kind text, p_slug text, p_favorite boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant();
begin
  if not p_favorite then
    delete from public.participant_favorites where user_id = caller and kind = p_kind and slug = p_slug;
  elsif (select count(*) from public.participant_favorites where user_id = caller) < 100 then
    insert into public.participant_favorites values (caller, p_kind, p_slug) on conflict do nothing;
  end if;
end;
$$;

-- Tournament history is derived from the participation record and the authoritative snapshot.
create function public.get_my_participation_history()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant();
begin
  return jsonb_build_object(
    'favorites', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'slug', slug))
      from public.participant_favorites where user_id = caller), '[]'::jsonb),
    'tournaments', coalesce((select jsonb_agg(jsonb_build_object(
      'code', l.join_code, 'name', coalesce(t.sync_snapshot->>'name', to_jsonb(t)->>'name', 'Tournament'), 'date', t.sync_snapshot->>'date',
      'state', public.tournament_public_state(t.id), 'registrationStatus', r.status,
      'finish', (select position from jsonb_array_elements_text(case
          when jsonb_typeof(t.sync_snapshot->'result'->'standings') = 'array'
          then t.sync_snapshot->'result'->'standings' else '[]'::jsonb end)
          with ordinality s(id, position) where s.id = r.player_id limit 1),
      'matches', coalesce((select jsonb_agg(jsonb_build_object(
          'won', m->>'winnerId' = r.player_id, 'score', m->'result'->>'score',
          'opponent', (select display_name from public.tournament_roster(t.sync_snapshot)
            where player_id <> r.player_id and m->'entrants' ? player_id limit 1)))
        from public.tournament_matches(t.sync_snapshot) m
        where m->>'state' = 'COMPLETE' and m->'entrants' ? r.player_id), '[]'::jsonb)
      ) order by r.created_at desc)
      from public.tournament_registrations r
      join public.tournaments t on t.id = r.tournament_id
      join public.tournament_listings l on l.tournament_id = t.id
      where r.user_id = caller and t.sync_deleted_at is null), '[]'::jsonb));
end;
$$;

revoke all on function public.get_public_tournament(text), public.get_public_tournament_bracket(text),
  public.list_public_tournaments(text, text), public.get_my_participant_profile(),
  public.save_my_participant_profile(text, text, text, text, text, text), public.register_for_tournament(text),
  public.withdraw_registration(text), public.request_account_link(text, text),
  public.ensure_tournament_listing(public.tournaments.id%type), public.update_tournament_listing(public.tournaments.id%type, jsonb),
  public.director_update_registration(public.tournaments.id%type, text, text, text), public.resolve_account_link(uuid, boolean, text),
  public.set_participant_favorite(text, text, boolean), public.get_my_participation_history()
  from public, anon, authenticated;
grant execute on function public.get_public_tournament(text), public.get_public_tournament_bracket(text),
  public.list_public_tournaments(text, text) to anon, authenticated;
grant execute on function public.get_my_participant_profile(),
  public.save_my_participant_profile(text, text, text, text, text, text), public.register_for_tournament(text),
  public.withdraw_registration(text), public.request_account_link(text, text),
  public.ensure_tournament_listing(public.tournaments.id%type), public.update_tournament_listing(public.tournaments.id%type, jsonb),
  public.director_update_registration(public.tournaments.id%type, text, text, text), public.resolve_account_link(uuid, boolean, text),
  public.set_participant_favorite(text, text, boolean), public.get_my_participation_history()
  to authenticated;

-- Private profile photos: each account can only reach its own folder.
do $$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
    values ('participant-avatars', 'participant-avatars', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
  execute $policy$create policy "participants_manage_own_avatar" on storage.objects for all to authenticated
    using (bucket_id = 'participant-avatars' and (storage.foldername(name))[1] = auth.uid()::text)
    with check (bucket_id = 'participant-avatars' and (storage.foldername(name))[1] = auth.uid()::text)$policy$;
end;
$$;

commit;
