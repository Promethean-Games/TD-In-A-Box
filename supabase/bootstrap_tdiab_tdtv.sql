-- TDIAB and TDTV transactional bootstrap. Existing application_reports is untouched.
-- Requires the Supabase SQL Editor role to have access to auth.users.
BEGIN;
SET LOCAL lock_timeout = '15s';

-- Validate and lock the one confirmed platform-admin Auth account before any DDL.
DO $$
DECLARE
  matching_accounts integer;
  confirmed_accounts integer;
  admin_user_id uuid;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE email_confirmed_at IS NOT NULL)
    INTO matching_accounts, confirmed_accounts
  FROM auth.users
  WHERE lower(email) = 'info@promethean-games.com';

  IF matching_accounts <> 1 OR confirmed_accounts <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one Auth account for info@promethean-games.com with a confirmed email; found % matching account(s), % confirmed.',
      matching_accounts, confirmed_accounts;
  END IF;

  SELECT id INTO admin_user_id
  FROM auth.users
  WHERE lower(email) = 'info@promethean-games.com'
    AND email_confirmed_at IS NOT NULL
  FOR UPDATE;

  IF admin_user_id IS NULL THEN
    RAISE EXCEPTION 'Confirmed platform administrator Auth account was not found.';
  END IF;
END;
$$;

-- BEGIN Repository core schema
create extension if not exists pgcrypto;

do $$ begin
  create type public.user_role as enum ('PLATFORM_ADMIN', 'VENUE_ADMIN', 'TD', 'USER');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.subscription_tier as enum ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.account_status as enum ('ACTIVE', 'INACTIVE', 'SUSPENDED');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.broadcast_status as enum ('LIVE', 'STANDBY', 'UP_NEXT');
exception when duplicate_object then null;
end $$;
create table if not exists public.platform_admin_config (
  id uuid primary key default gen_random_uuid(),
  admin_email text not null unique,
  is_active boolean not null default true,
  verified_by text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  username text check (username is null or username ~ '^[a-z0-9][a-z0-9._-]{2,29}$'),
  email text not null,
  role public.user_role not null default 'USER',
  tier public.subscription_tier not null default 'BASIC',
  status public.account_status not null default 'ACTIVE',
  verified boolean not null default false,
  venue_ids text[] not null default '{}',
  permissions text[] not null default '{}',
  td_profile_id text,
  td_channel_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists profiles_username_lower_unique_idx
  on public.profiles (lower(username))
  where username is not null;

create or replace function public.normalize_td_profile_username()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.username is not null then
    new.username := lower(btrim(new.username));
  end if;
  return new;
end;
$$;

drop trigger if exists normalize_td_profile_username on public.profiles;
create trigger normalize_td_profile_username
  before insert or update of username on public.profiles
  for each row execute function public.normalize_td_profile_username();

create or replace function public.prevent_self_service_profile_privilege_changes()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if auth.uid() is not null and auth.uid() = new.id then
    if tg_op = 'INSERT' then
      if new.role not in ('USER', 'TD')
        or new.tier <> 'BASIC'
        or new.status <> 'ACTIVE'
        or new.verified
        or cardinality(new.venue_ids) <> 0
        or cardinality(new.permissions) <> 0
        or new.td_profile_id is not null
        or new.td_channel_id is not null then
        raise exception 'Account access fields can only be assigned by trusted provisioning.';
      end if;
    elsif new.role is distinct from old.role
      or new.tier is distinct from old.tier
      or new.status is distinct from old.status
      or new.verified is distinct from old.verified
      or new.venue_ids is distinct from old.venue_ids
      or new.permissions is distinct from old.permissions
      or new.td_profile_id is distinct from old.td_profile_id
      or new.td_channel_id is distinct from old.td_channel_id then
      raise exception 'Account access fields can only be changed by an administrator.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_self_service_profile_privilege_changes on public.profiles;
create trigger prevent_self_service_profile_privilege_changes
  before insert or update on public.profiles
  for each row execute function public.prevent_self_service_profile_privilege_changes();

create table if not exists public.venues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  contact_email text,
  status public.account_status not null default 'ACTIVE',
  region text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.channels (
  id uuid primary key default gen_random_uuid(),
  number integer not null,
  name text not null,
  status public.broadcast_status not null default 'STANDBY',
  owner_type text not null default 'VENUE',
  owner_id uuid references public.venues(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tournaments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  name text not null,
  format text not null default 'SINGLE_ELIMINATION',
  status text not null default 'DRAFT',
  seeding_method text not null default 'ENTERED',
  table_count integer not null default 0,
  is_template boolean not null default false,
  venue_id uuid references public.venues(id) on delete set null,
  entry_fee numeric(10,2) not null default 0,
  green_fee numeric(10,2) not null default 0,
  payout_positions integer not null default 3,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tournament_players (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  display_name text not null,
  seed integer not null default 1,
  wins integer not null default 0,
  losses integer not null default 0,
  eliminated boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.broadcast_configs (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid references public.tournaments(id) on delete cascade,
  featured_channel_id uuid references public.channels(id) on delete set null,
  camera_preset text,
  overlay_duration_seconds integer not null default 8,
  sponsor_rotation boolean not null default true,
  stream_mode text not null default 'STANDBY',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sponsors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  enabled boolean not null default true,
  duration_seconds integer not null default 8,
  created_at timestamptz not null default now()
);

create or replace function public.is_platform_admin_user()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    join public.platform_admin_config pac
      on lower(p.email) = lower(pac.admin_email)
    where p.id = auth.uid()
      and lower(p.email) = 'info@promethean-games.com'
      and p.role = 'PLATFORM_ADMIN'
      and p.status = 'ACTIVE'
      and p.verified = true
      and pac.is_active = true
      and exists (
        select 1
        from auth.users u
        where u.id = p.id
          and lower(u.email) = lower(p.email)
          and u.email_confirmed_at is not null
      )
  );
$$;

alter table public.profiles enable row level security;
alter table public.venues enable row level security;
alter table public.channels enable row level security;
alter table public.tournaments enable row level security;
alter table public.tournament_players enable row level security;
alter table public.broadcast_configs enable row level security;
alter table public.sponsors enable row level security;
alter table public.platform_admin_config enable row level security;

drop policy if exists "profiles_are_private_to_owner" on public.profiles;
create policy "profiles_are_private_to_owner" on public.profiles
  for all using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "platform_admin_can_manage_profiles" on public.profiles;
create policy "platform_admin_can_manage_profiles" on public.profiles
  for all using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

drop policy if exists "platform_admin_can_manage_venues" on public.venues;
create policy "platform_admin_can_manage_venues" on public.venues
  for all using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

drop policy if exists "owners_and_platform_admins_can_manage_tournaments" on public.tournaments;
create policy "owners_and_platform_admins_can_manage_tournaments" on public.tournaments
  for all using (auth.uid() = owner_id or public.is_platform_admin_user())
  with check (auth.uid() = owner_id or public.is_platform_admin_user());

drop policy if exists "owners_and_platform_admins_can_manage_players" on public.tournament_players;
create policy "owners_and_platform_admins_can_manage_players" on public.tournament_players
  for all using (
    exists (
      select 1 from public.tournaments t
      where t.id = tournament_id and (
        t.owner_id = auth.uid()
        or public.is_platform_admin_user()
      )
    )
  )
  with check (
    exists (
      select 1 from public.tournaments t
      where t.id = tournament_id and (
        t.owner_id = auth.uid()
        or public.is_platform_admin_user()
      )
    )
  );

drop policy if exists "owners_and_admins_can_manage_broadcast_config" on public.broadcast_configs;
create policy "owners_and_admins_can_manage_broadcast_config" on public.broadcast_configs
  for all using (
    exists (
      select 1 from public.tournaments t
      where t.id = tournament_id and (
        t.owner_id = auth.uid()
        or public.is_platform_admin_user()
      )
    )
  )
  with check (
    exists (
      select 1 from public.tournaments t
      where t.id = tournament_id and (
        t.owner_id = auth.uid()
        or public.is_platform_admin_user()
      )
    )
  );

drop policy if exists "public_read_sponsors" on public.sponsors;
create policy "public_read_sponsors" on public.sponsors
  for select using (true);

drop policy if exists "platform_admin_can_manage_sponsors" on public.sponsors;
create policy "platform_admin_can_manage_sponsors" on public.sponsors
  for all using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  clean_username text;
  assigned_role public.user_role := 'USER';
begin
  if new.raw_user_meta_data ->> 'portal_target' = 'directors' then
    clean_username := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
    if clean_username !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then
      raise exception 'Choose a username with 3-30 letters, numbers, dots, underscores or hyphens.';
    end if;
    assigned_role := 'TD';
  end if;

  insert into public.profiles (id, name, username, email, role, tier, status, verified)
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'name'), ''), clean_username, split_part(new.email, '@', 1)),
    clean_username,
    new.email,
    assigned_role,
    'BASIC',
    'ACTIVE',
    false
  )
  on conflict (id) do nothing;

  update auth.users u
  set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
    'role', assigned_role,
    'tier', 'BASIC',
    'status', 'ACTIVE',
    'verified', false
  )
  where u.id = new.id;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

revoke all on function public.is_platform_admin_user() from public, anon;
grant execute on function public.is_platform_admin_user() to authenticated;

create or replace function public.enforce_platform_admin_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  configured_email text;
  confirmed_email timestamptz;
begin
  select lower(admin_email)
  into configured_email
  from public.platform_admin_config
  where is_active = true
  order by created_at asc
  limit 1;

  if new.role = 'PLATFORM_ADMIN' then
    if lower(new.email) <> 'info@promethean-games.com'
      or configured_email is distinct from 'info@promethean-games.com' then
      raise exception 'Only the configured platform administrator account may be assigned the Platform Admin role.';
    end if;

    select u.email_confirmed_at
    into confirmed_email
    from auth.users u
    where u.id = new.id
      and lower(u.email) = lower(new.email);

    if confirmed_email is null then
      raise exception 'The platform administrator Auth account must have a confirmed email address.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists platform_admin_role_guard on public.profiles;
create trigger platform_admin_role_guard
  before insert or update on public.profiles
  for each row
  execute function public.enforce_platform_admin_email();

drop policy if exists "platform_admin_config_is_private" on public.platform_admin_config;
create policy "platform_admin_config_is_private" on public.platform_admin_config
  for all using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

insert into public.platform_admin_config (admin_email, is_active, verified_by, verified_at)
values (
  'info@promethean-games.com',
  true,
  'system-bootstrap',
  now()
)
on conflict (admin_email) do nothing;
-- END Repository core schema

-- BEGIN TDTV comments migration 20261216000000
create table if not exists public.tdtv_comment_rooms (
  tournament_id text primary key check (length(tournament_id) between 1 and 100),
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.tdtv_comments (
  id uuid primary key,
  tournament_id text not null references public.tdtv_comment_rooms(tournament_id) on delete cascade,
  author_id uuid references auth.users(id) on delete cascade,
  display_name text not null check (length(display_name) between 1 and 32 and length(btrim(display_name)) > 0),
  body text not null check (length(body) between 1 and 300 and length(btrim(body)) > 0),
  created_at timestamptz not null default now()
);

create index if not exists tdtv_comments_tournament_created_at_idx
  on public.tdtv_comments (tournament_id, created_at desc);

alter table public.tdtv_comment_rooms enable row level security;
alter table public.tdtv_comments enable row level security;

drop policy if exists "public_can_read_tdtv_comment_rooms" on public.tdtv_comment_rooms;
create policy "public_can_read_tdtv_comment_rooms"
  on public.tdtv_comment_rooms for select to anon, authenticated using (true);

drop policy if exists "public_can_read_tdtv_comments" on public.tdtv_comments;
create policy "public_can_read_tdtv_comments"
  on public.tdtv_comments for select to anon, authenticated using (true);

revoke all on public.tdtv_comment_rooms from anon, authenticated;
revoke all on public.tdtv_comments from anon, authenticated;
grant select on public.tdtv_comment_rooms to anon, authenticated;
grant select on public.tdtv_comments to anon, authenticated;

create or replace function public.post_tdtv_comment(
  p_message_id uuid,
  p_tournament_id text,
  p_display_name text,
  p_body text
)
returns table (id uuid, tournament_id text, display_name text, body text, created_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  existing_comment public.tdtv_comments%rowtype;
  room_closed_at timestamptz;
  author_id uuid := auth.uid();
  clean_name text;
  clean_body text := btrim(p_body);
begin
  if author_id is null then
    raise exception 'Sign in or create a profile before commenting.';
  end if;

  select coalesce(nullif(btrim(p.username), ''), nullif(btrim(p.name), ''))
  into clean_name
  from public.profiles p
  where p.id = author_id and p.status = 'ACTIVE';
  if clean_name is null then
    raise exception 'Create an active profile before commenting.';
  end if;

  if p_message_id is null
    or p_tournament_id is null
    or length(p_tournament_id) < 1
    or length(p_tournament_id) > 100 then
    raise exception 'Invalid tournament comment identifiers.';
  end if;

  if clean_name is null or length(clean_name) < 1 or length(clean_name) > 32 then
    raise exception 'Display name must contain 1 to 32 characters.';
  end if;
  if clean_body is null or length(clean_body) < 1 or length(clean_body) > 300 then
    raise exception 'Comment must contain 1 to 300 characters.';
  end if;

  select c.* into existing_comment
  from public.tdtv_comments c
  where c.id = p_message_id and c.tournament_id = p_tournament_id;
  if found then
    if existing_comment.author_id is not null and existing_comment.author_id <> author_id then
      raise exception 'This comment belongs to another profile.';
    end if;
    return query select existing_comment.id, existing_comment.tournament_id, existing_comment.display_name, existing_comment.body, existing_comment.created_at;
    return;
  end if;

  insert into public.tdtv_comment_rooms (tournament_id)
  values (p_tournament_id)
  on conflict (tournament_id) do nothing;

  select r.closed_at into room_closed_at
  from public.tdtv_comment_rooms r
  where r.tournament_id = p_tournament_id
  for update;
  if room_closed_at is not null then
    raise exception 'Comments are closed for this tournament.';
  end if;

  select c.* into existing_comment
  from public.tdtv_comments c
  where c.id = p_message_id and c.tournament_id = p_tournament_id;
  if found then
    if existing_comment.author_id is not null and existing_comment.author_id <> author_id then
      raise exception 'This comment belongs to another profile.';
    end if;
    return query select existing_comment.id, existing_comment.tournament_id, existing_comment.display_name, existing_comment.body, existing_comment.created_at;
    return;
  end if;

  return query insert into public.tdtv_comments as inserted (id, tournament_id, author_id, display_name, body)
  values (p_message_id, p_tournament_id, author_id, clean_name, clean_body)
  returning inserted.id, inserted.tournament_id, inserted.display_name, inserted.body, inserted.created_at;
end;
$$;

create or replace function public.close_tdtv_comment_room(p_tournament_id text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in with the tournament owner account to close comments.';
  end if;

  if p_tournament_id is null
    or length(p_tournament_id) < 1
    or length(p_tournament_id) > 100 then
    raise exception 'Invalid tournament identifier.';
  end if;

  if not exists (
    select 1
    from public.tournaments t
    where t.id::text = p_tournament_id
      and (
        t.owner_id = auth.uid()
      )
  ) then
    raise exception 'This tournament is not registered to your account on the server; comments cannot be closed by this client.';
  end if;

  insert into public.tdtv_comment_rooms (tournament_id, closed_at, closed_by)
  values (p_tournament_id, now(), auth.uid())
  on conflict (tournament_id) do update
    set closed_at = coalesce(public.tdtv_comment_rooms.closed_at, excluded.closed_at),
        closed_by = coalesce(public.tdtv_comment_rooms.closed_by, excluded.closed_by);

  return true;
end;
$$;

revoke all on function public.post_tdtv_comment(uuid, text, text, text) from public;
revoke execute on function public.post_tdtv_comment(uuid, text, text, text) from anon;
grant execute on function public.post_tdtv_comment(uuid, text, text, text) to authenticated;

revoke all on function public.close_tdtv_comment_room(text) from public, anon;
grant execute on function public.close_tdtv_comment_room(text) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.tdtv_comments;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication is unavailable; enable Postgres Changes for TDTV comments manually.';
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.tdtv_comment_rooms;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication is unavailable; enable Postgres Changes for TDTV comment rooms manually.';
end;
$$;
-- END TDTV comments migration 20261216000000

-- BEGIN TDTV persistent broadcasts migration 20261216010000
create table if not exists public.tdtv_broadcasts (
  broadcast_id uuid not null default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  tournament_id text not null check (length(btrim(tournament_id)) between 1 and 100),
  channel_id text not null check (length(btrim(channel_id)) between 1 and 64),
  channel_number text not null default '00',
  title text not null check (length(btrim(title)) between 1 and 120),
  venue_name text check (venue_name is null or length(btrim(venue_name)) between 1 and 100),
  format text not null default 'Tournament',
  time_zone text not null default 'UTC',
  public_info jsonb not null default '{}'::jsonb,
  scheduled_start_at timestamptz not null,
  scheduled_end_at timestamptz,
  status text not null default 'SCHEDULED'
    check (status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED', 'ENDED', 'CANCELLED')),
  started_at timestamptz,
  ended_at timestamptz,
  cancelled_at timestamptz,
  heartbeat_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, tournament_id),
  check (scheduled_end_at is null or scheduled_end_at >= scheduled_start_at)
);

create table if not exists public.tdtv_broadcast_directory (
  broadcast_id uuid not null,
  channel_id text primary key,
  channel_number text not null default '00',
  title text not null,
  venue_name text,
  format text not null default 'Tournament',
  time_zone text not null default 'UTC',
  public_info jsonb not null default '{}'::jsonb,
  scheduled_start_at timestamptz not null,
  scheduled_end_at timestamptz,
  status text not null
    check (status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED', 'ENDED', 'CANCELLED')),
  started_at timestamptz,
  ended_at timestamptz,
  heartbeat_at timestamptz,
  updated_at timestamptz not null
);

alter table public.tdtv_broadcasts
  add column if not exists broadcast_id uuid not null default gen_random_uuid(),
  add column if not exists channel_number text not null default '00',
  add column if not exists format text not null default 'Tournament',
  add column if not exists time_zone text not null default 'UTC',
  add column if not exists public_info jsonb not null default '{}'::jsonb;
alter table public.tdtv_broadcast_directory
  add column if not exists broadcast_id uuid,
  add column if not exists channel_number text not null default '00',
  add column if not exists format text not null default 'Tournament',
  add column if not exists time_zone text not null default 'UTC',
  add column if not exists public_info jsonb not null default '{}'::jsonb;
update public.tdtv_broadcast_directory d
set broadcast_id = b.broadcast_id
from public.tdtv_broadcasts b
where d.channel_id = b.channel_id and d.broadcast_id is null;
update public.tdtv_broadcast_directory
set broadcast_id = gen_random_uuid()
where broadcast_id is null;
alter table public.tdtv_broadcast_directory alter column broadcast_id set not null;
create unique index if not exists tdtv_broadcasts_broadcast_id_idx
  on public.tdtv_broadcasts (broadcast_id);
create unique index if not exists tdtv_broadcast_directory_broadcast_id_idx
  on public.tdtv_broadcast_directory (broadcast_id);
alter table public.tdtv_broadcasts drop constraint if exists tdtv_broadcasts_status_check;
alter table public.tdtv_broadcasts add constraint tdtv_broadcasts_status_check
  check (status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED', 'ENDED', 'CANCELLED'));
alter table public.tdtv_broadcast_directory drop constraint if exists tdtv_broadcast_directory_status_check;
alter table public.tdtv_broadcast_directory add constraint tdtv_broadcast_directory_status_check
  check (status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED', 'ENDED', 'CANCELLED'));

create index if not exists tdtv_broadcasts_owner_updated_at_idx
  on public.tdtv_broadcasts (owner_id, updated_at desc);
alter table public.tdtv_broadcasts
  drop constraint if exists tdtv_broadcasts_channel_id_key;
create unique index if not exists tdtv_broadcasts_active_channel_id_key
  on public.tdtv_broadcasts (channel_id)
  where status not in ('ENDED', 'CANCELLED');
create index if not exists tdtv_broadcast_directory_schedule_idx
  on public.tdtv_broadcast_directory (scheduled_start_at);

alter table public.tdtv_broadcasts enable row level security;
alter table public.tdtv_broadcast_directory enable row level security;

drop policy if exists "public_can_read_tdtv_broadcast_directory"
  on public.tdtv_broadcast_directory;
create policy "public_can_read_tdtv_broadcast_directory"
  on public.tdtv_broadcast_directory
  for select to anon, authenticated using (true);

revoke all on public.tdtv_broadcasts from public, anon, authenticated;
revoke all on public.tdtv_broadcast_directory from public, anon, authenticated;
grant select on public.tdtv_broadcast_directory to anon, authenticated;

create or replace function public.can_manage_tdtv_broadcasts()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.status = 'ACTIVE'
      and (
        (p.role in ('TD', 'VENUE_ADMIN') and p.tier in ('PRO_PLUS', 'VENUE'))
        or (
          p.role = 'PLATFORM_ADMIN'
          and p.verified
          and lower(p.email) = 'info@promethean-games.com'
          and exists (
            select 1
            from auth.users u
            where u.id = p.id
              and lower(u.email) = lower(p.email)
              and u.email_confirmed_at is not null
          )
        )
      )
  );
$$;

revoke all on function public.can_manage_tdtv_broadcasts() from public, anon, authenticated;

create or replace function public.publish_tdtv_broadcast(p_payload jsonb)
returns table (
  broadcast_id uuid,
  channel_id text,
  tournament_id text,
  channel_number text,
  title text,
  venue_name text,
  format text,
  time_zone text,
  public_info jsonb,
  scheduled_start_at timestamptz,
  scheduled_end_at timestamptz,
  status text,
  started_at timestamptz,
  ended_at timestamptz,
  heartbeat_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  broadcast_row public.tdtv_broadcasts%rowtype;
  payload_key text;
  previous_channel_id text;
  previous_status text;
  previous_updated_at timestamptz;
  clean_channel_id text;
  clean_tournament_id text;
  clean_title text;
  clean_venue_name text;
  clean_channel_number text;
  clean_format text;
  clean_time_zone text;
  public_key text;
  public_value jsonb;
  clean_public_info jsonb;
  schedule_start timestamptz;
  schedule_end timestamptz;
  expected_updated_at timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Sign in to publish a TDTV broadcast.';
  end if;
  if not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active TD or Venue Admin with the required TDTV entitlement is required.';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Broadcast payload must be a JSON object.';
  end if;
  for payload_key in select jsonb_object_keys(p_payload)
  loop
    if payload_key not in (
      'channel_id', 'tournament_id', 'channel_number', 'title', 'venue_name',
      'format', 'time_zone', 'public_info',
      'scheduled_start_at', 'scheduled_end_at', 'expected_updated_at'
    ) then
      raise exception 'Unsupported broadcast field: %', payload_key;
    end if;
  end loop;

  clean_channel_id := nullif(btrim(p_payload ->> 'channel_id'), '');
  clean_tournament_id := nullif(btrim(p_payload ->> 'tournament_id'), '');
  clean_title := nullif(btrim(p_payload ->> 'title'), '');
  clean_venue_name := nullif(btrim(p_payload ->> 'venue_name'), '');
  clean_channel_number := coalesce(nullif(btrim(p_payload ->> 'channel_number'), ''), '00');
  clean_format := coalesce(nullif(btrim(p_payload ->> 'format'), ''), 'Tournament');
  clean_time_zone := coalesce(nullif(btrim(p_payload ->> 'time_zone'), ''), 'UTC');
  if p_payload ? 'public_info' and jsonb_typeof(p_payload -> 'public_info') <> 'object' then
    raise exception 'Public information must be a JSON object.';
  end if;
  clean_public_info := coalesce(p_payload -> 'public_info', '{}'::jsonb);
  for public_key, public_value in select key, value from jsonb_each(clean_public_info)
  loop
    if public_key not in ('now', 'next', 'round', 'location')
      or jsonb_typeof(public_value) <> 'string'
      or length(public_value #>> '{}') > 180 then
      raise exception 'Public information contains an unsupported field or value.';
    end if;
  end loop;
  if clean_channel_id is null or length(clean_channel_id) > 64
    or clean_tournament_id is null or length(clean_tournament_id) > 100
    or clean_title is null or length(clean_title) > 120
    or (clean_venue_name is not null and length(clean_venue_name) > 100)
    or length(clean_channel_number) > 12
    or length(clean_format) > 80
    or length(clean_time_zone) > 64
    or p_payload ->> 'scheduled_start_at' is null then
    raise exception 'A valid channel, tournament, title, and scheduled start are required.';
  end if;
  if lower(clean_channel_id) = 'channel-info' or lower(clean_title) = 'info' then
    raise exception 'The Info channel cannot be published to TDTV.';
  end if;

  begin
    schedule_start := (p_payload ->> 'scheduled_start_at')::timestamptz;
    if p_payload ->> 'expected_updated_at' is not null then
      expected_updated_at := (p_payload ->> 'expected_updated_at')::timestamptz;
    end if;
    if p_payload ->> 'scheduled_end_at' is not null then
      schedule_end := (p_payload ->> 'scheduled_end_at')::timestamptz;
    end if;
  exception when others then
    raise exception 'Invalid broadcast schedule timestamp.';
  end;
  if schedule_end is not null and schedule_end < schedule_start then
    raise exception 'Scheduled end must be at or after scheduled start.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || clean_tournament_id, 0));
  perform pg_advisory_xact_lock(hashtextextended('tdtv-channel:' || clean_channel_id, 0));

  if exists (
    select 1
    from public.tdtv_broadcasts b
    where b.channel_id = clean_channel_id
      and b.status not in ('ENDED', 'CANCELLED')
      and (b.owner_id <> auth.uid() or b.tournament_id <> clean_tournament_id)
  ) then
    raise exception 'This TDTV channel already has an active broadcast. End it before publishing another tournament.';
  end if;

  select b.channel_id, b.status, b.updated_at
    into previous_channel_id, previous_status, previous_updated_at
  from public.tdtv_broadcasts b
  where b.owner_id = auth.uid()
    and b.tournament_id = clean_tournament_id
  for update;
  if previous_status = 'ENDED' then
    raise exception 'An ended TDTV broadcast cannot be rescheduled.';
  end if;
  if previous_channel_id is not null and expected_updated_at is null then
    raise exception 'Reload this TDTV broadcast before updating it.';
  end if;
  if expected_updated_at is not null and expected_updated_at is distinct from previous_updated_at then
    raise exception 'This TDTV broadcast changed elsewhere. Reload it before saving your changes.';
  end if;

  insert into public.tdtv_broadcasts as existing (
    owner_id, tournament_id, channel_id, channel_number, title, venue_name,
    format, time_zone, public_info,
    scheduled_start_at, scheduled_end_at, status
  )
  values (
    auth.uid(), clean_tournament_id, clean_channel_id,
    clean_channel_number,
    clean_title, clean_venue_name,
    clean_format,
    clean_time_zone,
    clean_public_info,
    schedule_start, schedule_end, 'SCHEDULED'
  )
  on conflict on constraint tdtv_broadcasts_pkey do update
  set channel_id = excluded.channel_id,
      channel_number = excluded.channel_number,
      title = excluded.title,
      venue_name = excluded.venue_name,
      format = excluded.format,
      time_zone = excluded.time_zone,
      public_info = excluded.public_info,
      scheduled_start_at = excluded.scheduled_start_at,
      scheduled_end_at = excluded.scheduled_end_at,
      status = case when existing.status = 'CANCELLED' then 'SCHEDULED' else existing.status end,
      started_at = case when existing.status = 'CANCELLED' then null else existing.started_at end,
      ended_at = case when existing.status = 'CANCELLED' then null else existing.ended_at end,
      cancelled_at = null,
      heartbeat_at = case when existing.status = 'CANCELLED' then null else existing.heartbeat_at end,
      updated_at = now()
  returning existing.* into broadcast_row;

  if previous_channel_id is not null
    and previous_channel_id is distinct from broadcast_row.channel_id then
    delete from public.tdtv_broadcast_directory d
    where d.channel_id = previous_channel_id;
  end if;
  delete from public.tdtv_broadcast_directory d
  where not exists (
    select 1
    from public.tdtv_broadcasts b
    where b.channel_id = d.channel_id
  );

  insert into public.tdtv_broadcast_directory (
    broadcast_id, channel_id, channel_number, title, venue_name, format, time_zone, public_info,
    scheduled_start_at, scheduled_end_at,
    status, started_at, ended_at, heartbeat_at, updated_at
  )
  values (
    broadcast_row.broadcast_id, broadcast_row.channel_id, broadcast_row.channel_number, broadcast_row.title,
    broadcast_row.venue_name, broadcast_row.format, broadcast_row.time_zone, broadcast_row.public_info,
    broadcast_row.scheduled_start_at, broadcast_row.scheduled_end_at,
    broadcast_row.status, broadcast_row.started_at, broadcast_row.ended_at,
    broadcast_row.heartbeat_at, broadcast_row.updated_at
  )
  on conflict on constraint tdtv_broadcast_directory_pkey do update set
    broadcast_id = excluded.broadcast_id,
    channel_number = excluded.channel_number,
    title = excluded.title,
    venue_name = excluded.venue_name,
    format = excluded.format,
    time_zone = excluded.time_zone,
    public_info = excluded.public_info,
    scheduled_start_at = excluded.scheduled_start_at,
    scheduled_end_at = excluded.scheduled_end_at,
    status = excluded.status,
    started_at = excluded.started_at,
    ended_at = excluded.ended_at,
    heartbeat_at = excluded.heartbeat_at,
    updated_at = excluded.updated_at;

  return query select
    broadcast_row.broadcast_id, broadcast_row.channel_id, broadcast_row.tournament_id, broadcast_row.channel_number,
    broadcast_row.title, broadcast_row.venue_name, broadcast_row.format,
    broadcast_row.time_zone, broadcast_row.public_info,
    broadcast_row.scheduled_start_at, broadcast_row.scheduled_end_at,
    broadcast_row.status, broadcast_row.started_at, broadcast_row.ended_at,
    broadcast_row.heartbeat_at, broadcast_row.created_at, broadcast_row.updated_at;
end;
$$;

create or replace function public.update_tdtv_broadcast_status(
  p_channel_id text,
  p_status text,
  p_expected_updated_at timestamptz
)
returns table (
  broadcast_id uuid,
  channel_id text,
  tournament_id text,
  channel_number text,
  title text,
  venue_name text,
  format text,
  time_zone text,
  public_info jsonb,
  scheduled_start_at timestamptz,
  scheduled_end_at timestamptz,
  status text,
  started_at timestamptz,
  ended_at timestamptz,
  heartbeat_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  broadcast_row public.tdtv_broadcasts%rowtype;
  requested_status text := upper(btrim(p_status));
begin
  if auth.uid() is null then
    raise exception 'Sign in to update a TDTV broadcast.';
  end if;
  if not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active TD or Venue Admin with the required TDTV entitlement is required.';
  end if;
  if p_channel_id is null or length(btrim(p_channel_id)) not between 1 and 64
    or requested_status is null
    or requested_status not in ('STANDBY', 'LIVE', 'INTERRUPTED', 'ENDED', 'CANCELLED') then
    raise exception 'Invalid broadcast channel or status.';
  end if;

  select b.* into broadcast_row
  from public.tdtv_broadcasts b
  where b.channel_id = btrim(p_channel_id)
    and b.owner_id = auth.uid()
    and b.status not in ('ENDED', 'CANCELLED')
  for update;
  if not found then
    raise exception 'Broadcast not found for the signed-in owner.';
  end if;

  if requested_status = broadcast_row.status then
    return query select
      broadcast_row.broadcast_id, broadcast_row.channel_id, broadcast_row.tournament_id, broadcast_row.channel_number,
      broadcast_row.title, broadcast_row.venue_name, broadcast_row.format,
      broadcast_row.time_zone, broadcast_row.public_info,
      broadcast_row.scheduled_start_at, broadcast_row.scheduled_end_at,
      broadcast_row.status, broadcast_row.started_at, broadcast_row.ended_at,
      broadcast_row.heartbeat_at, broadcast_row.created_at, broadcast_row.updated_at;
    return;
  end if;
  if p_expected_updated_at is null or p_expected_updated_at is distinct from broadcast_row.updated_at then
    raise exception 'This TDTV broadcast changed elsewhere. Reload it before changing its status.';
  end if;

  if requested_status <> broadcast_row.status and not (
    (broadcast_row.status = 'SCHEDULED' and requested_status in ('STANDBY', 'LIVE', 'CANCELLED'))
    or (broadcast_row.status = 'STANDBY' and requested_status in ('LIVE', 'CANCELLED'))
    or (broadcast_row.status = 'LIVE' and requested_status in ('STANDBY', 'INTERRUPTED', 'ENDED', 'CANCELLED'))
    or (broadcast_row.status = 'INTERRUPTED' and requested_status in ('LIVE', 'ENDED', 'CANCELLED'))
  ) then
    raise exception 'Invalid broadcast lifecycle transition from % to %.',
      broadcast_row.status, requested_status;
  end if;

  update public.tdtv_broadcasts b
  set status = requested_status,
      started_at = case
        when requested_status = 'LIVE' then coalesce(b.started_at, now())
        else b.started_at
      end,
      ended_at = case
        when requested_status = 'ENDED' then coalesce(b.ended_at, now())
        else b.ended_at
      end,
      cancelled_at = case
        when requested_status = 'CANCELLED' then coalesce(b.cancelled_at, now())
        else b.cancelled_at
      end,
      heartbeat_at = case
        when requested_status = 'LIVE' then now()
        else b.heartbeat_at
      end,
      updated_at = case
        when requested_status = b.status then b.updated_at
        else now()
      end
  where b.owner_id = auth.uid() and b.broadcast_id = broadcast_row.broadcast_id
  returning b.* into broadcast_row;

  update public.tdtv_broadcast_directory d
  set status = broadcast_row.status,
      started_at = broadcast_row.started_at,
      ended_at = broadcast_row.ended_at,
      heartbeat_at = broadcast_row.heartbeat_at,
      updated_at = broadcast_row.updated_at
  where d.channel_id = broadcast_row.channel_id
    and d.broadcast_id = broadcast_row.broadcast_id;

  return query select
    broadcast_row.broadcast_id, broadcast_row.channel_id, broadcast_row.tournament_id, broadcast_row.channel_number,
    broadcast_row.title, broadcast_row.venue_name, broadcast_row.format,
    broadcast_row.time_zone, broadcast_row.public_info,
    broadcast_row.scheduled_start_at, broadcast_row.scheduled_end_at,
    broadcast_row.status, broadcast_row.started_at, broadcast_row.ended_at,
    broadcast_row.heartbeat_at, broadcast_row.created_at, broadcast_row.updated_at;
end;
$$;

create or replace function public.heartbeat_tdtv_broadcast(p_channel_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  heartbeat_time timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'Sign in to send a TDTV heartbeat.';
  end if;
  if not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active TD or Venue Admin with the required TDTV entitlement is required.';
  end if;
  if p_channel_id is null or length(btrim(p_channel_id)) not between 1 and 64 then
    raise exception 'Invalid broadcast channel.';
  end if;

  update public.tdtv_broadcasts b
  set heartbeat_at = heartbeat_time
  where b.channel_id = btrim(p_channel_id)
    and b.owner_id = auth.uid()
    and b.status = 'LIVE';
  if not found then
    raise exception 'A live broadcast owned by the signed-in user was not found.';
  end if;

  update public.tdtv_broadcast_directory d
  set heartbeat_at = heartbeat_time
  where d.channel_id = btrim(p_channel_id);
end;
$$;

create or replace function public.get_tdtv_broadcast_directory()
returns table (
  broadcast_id uuid,
  channel_id text,
  channel_number text,
  title text,
  venue_name text,
  format text,
  time_zone text,
  public_info jsonb,
  scheduled_start_at timestamptz,
  scheduled_end_at timestamptz,
  status text,
  started_at timestamptz,
  ended_at timestamptz,
  heartbeat_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    d.broadcast_id, d.channel_id, d.channel_number, d.title, d.venue_name, d.format, d.time_zone,
    d.public_info, d.scheduled_start_at, d.scheduled_end_at,
    case
      when d.status = 'LIVE'
        and (d.heartbeat_at is null or d.heartbeat_at < now() - interval '90 seconds')
        then 'INTERRUPTED'
      else d.status
    end as status,
    d.started_at, d.ended_at, d.heartbeat_at, d.updated_at
  from public.tdtv_broadcast_directory d
  order by d.scheduled_start_at, d.channel_id;
$$;

create or replace function public.get_my_tdtv_broadcasts()
returns table (
  broadcast_id uuid,
  channel_id text,
  tournament_id text,
  channel_number text,
  title text,
  venue_name text,
  format text,
  time_zone text,
  public_info jsonb,
  scheduled_start_at timestamptz,
  scheduled_end_at timestamptz,
  status text,
  started_at timestamptz,
  ended_at timestamptz,
  heartbeat_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to view your TDTV broadcasts.';
  end if;

  return query select
    b.broadcast_id, b.channel_id, b.tournament_id, b.channel_number, b.title, b.venue_name,
    b.format, b.time_zone, b.public_info,
    b.scheduled_start_at, b.scheduled_end_at,
    case
      when b.status = 'LIVE'
        and (b.heartbeat_at is null or b.heartbeat_at < now() - interval '90 seconds')
        then 'INTERRUPTED'
      else b.status
    end,
    b.started_at,
    b.ended_at, b.heartbeat_at, b.created_at, b.updated_at
  from public.tdtv_broadcasts b
  where b.owner_id = auth.uid()
  order by b.updated_at asc;
end;
$$;

revoke all on function public.publish_tdtv_broadcast(jsonb) from public, anon, authenticated;
revoke all on function public.update_tdtv_broadcast_status(text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.heartbeat_tdtv_broadcast(text) from public, anon, authenticated;
revoke all on function public.get_tdtv_broadcast_directory() from public, anon, authenticated;
revoke all on function public.get_my_tdtv_broadcasts() from public, anon, authenticated;

grant execute on function public.publish_tdtv_broadcast(jsonb) to authenticated;
grant execute on function public.update_tdtv_broadcast_status(text, text, timestamptz) to authenticated;
grant execute on function public.heartbeat_tdtv_broadcast(text) to authenticated;
grant execute on function public.get_tdtv_broadcast_directory() to anon, authenticated;
grant execute on function public.get_my_tdtv_broadcasts() to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.tdtv_broadcast_directory;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication is unavailable; enable Postgres Changes for the safe TDTV directory manually.';
end;
$$;
-- END TDTV persistent broadcasts migration 20261216010000

-- BEGIN Director profile migration 20261217010000
alter table public.profiles
  add column if not exists username text;

update public.profiles
set username = lower(btrim(username))
where username is not null;

alter table public.profiles
  drop constraint if exists profiles_username_format_check;
alter table public.profiles
  add constraint profiles_username_format_check
  check (username is null or username ~ '^[a-z0-9][a-z0-9._-]{2,29}$');

create unique index if not exists profiles_username_lower_unique_idx
  on public.profiles (lower(username))
  where username is not null;

create or replace function public.normalize_td_profile_username()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.username is not null then
    new.username := lower(btrim(new.username));
  end if;
  return new;
end;
$$;

drop trigger if exists normalize_td_profile_username on public.profiles;
create trigger normalize_td_profile_username
  before insert or update of username on public.profiles
  for each row execute function public.normalize_td_profile_username();

create or replace function public.prevent_self_service_profile_privilege_changes()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if auth.uid() is not null and auth.uid() = new.id then
    if tg_op = 'INSERT' then
      if new.role not in ('USER', 'TD')
        or new.tier <> 'BASIC'
        or new.status <> 'ACTIVE'
        or new.verified
        or cardinality(new.venue_ids) <> 0
        or cardinality(new.permissions) <> 0
        or new.td_profile_id is not null
        or new.td_channel_id is not null then
        raise exception 'Account access fields can only be assigned by trusted provisioning.';
      end if;
    elsif new.role is distinct from old.role
      or new.tier is distinct from old.tier
      or new.status is distinct from old.status
      or new.verified is distinct from old.verified
      or new.venue_ids is distinct from old.venue_ids
      or new.permissions is distinct from old.permissions
      or new.td_profile_id is distinct from old.td_profile_id
      or new.td_channel_id is distinct from old.td_channel_id then
      raise exception 'Account access fields can only be changed by an administrator.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_self_service_profile_privilege_changes on public.profiles;
create trigger prevent_self_service_profile_privilege_changes
  before insert or update on public.profiles
  for each row execute function public.prevent_self_service_profile_privilege_changes();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  clean_username text;
  assigned_role public.user_role := 'USER';
begin
  if new.raw_user_meta_data ->> 'portal_target' = 'directors' then
    clean_username := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
    if clean_username !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then
      raise exception 'Choose a username with 3-30 letters, numbers, dots, underscores or hyphens.';
    end if;
    assigned_role := 'TD';
  end if;

  begin
    insert into public.profiles (id, name, email, username, role, tier, status, verified)
    values (
      new.id,
      coalesce(nullif(btrim(new.raw_user_meta_data ->> 'name'), ''), clean_username, split_part(new.email, '@', 1)),
      new.email,
      clean_username,
      assigned_role,
      'BASIC',
      'ACTIVE',
      false
    )
    on conflict (id) do nothing;
  exception
    when unique_violation then
      raise exception 'That TD username is already in use.';
  end;

  update auth.users u
  set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
    'role', assigned_role,
    'tier', 'BASIC',
    'status', 'ACTIVE',
    'verified', false
  )
  where u.id = new.id;

  return new;
end;
$$;

comment on column public.profiles.username is
  'Case-insensitive unique TD portal username; assigned during email/password signup.';
-- END Director profile migration 20261217010000

-- BEGIN Trusted admin RLS migration 20261217020000
create or replace function public.is_platform_admin_user()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    join public.platform_admin_config pac
      on lower(p.email) = lower(pac.admin_email)
    where p.id = auth.uid()
      and lower(p.email) = 'info@promethean-games.com'
      and p.role = 'PLATFORM_ADMIN'
      and p.status = 'ACTIVE'
      and p.verified = true
      and pac.is_active = true
      and exists (
        select 1
        from auth.users u
        where u.id = p.id
          and lower(u.email) = lower(p.email)
          and u.email_confirmed_at is not null
      )
  );
$$;

revoke all on function public.is_platform_admin_user() from public, anon;
grant execute on function public.is_platform_admin_user() to authenticated;

alter table public.profiles enable row level security;
alter table public.venues enable row level security;
alter table public.tournaments enable row level security;
alter table public.tournament_players enable row level security;
alter table public.broadcast_configs enable row level security;
alter table public.sponsors enable row level security;
alter table public.platform_admin_config enable row level security;

drop policy if exists "platform_admin_can_manage_profiles" on public.profiles;
create policy "platform_admin_can_manage_profiles" on public.profiles
  for all to authenticated
  using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

drop policy if exists "platform_admin_can_manage_venues" on public.venues;
create policy "platform_admin_can_manage_venues" on public.venues
  for all to authenticated
  using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

drop policy if exists "owners_and_platform_admins_can_manage_tournaments" on public.tournaments;
create policy "owners_and_platform_admins_can_manage_tournaments" on public.tournaments
  for all to authenticated
  using (auth.uid() = owner_id or public.is_platform_admin_user())
  with check (auth.uid() = owner_id or public.is_platform_admin_user());

drop policy if exists "owners_and_platform_admins_can_manage_players" on public.tournament_players;
create policy "owners_and_platform_admins_can_manage_players" on public.tournament_players
  for all to authenticated
  using (
    exists (
      select 1
      from public.tournaments t
      where t.id = tournament_id
        and (t.owner_id = auth.uid() or public.is_platform_admin_user())
    )
  )
  with check (
    exists (
      select 1
      from public.tournaments t
      where t.id = tournament_id
        and (t.owner_id = auth.uid() or public.is_platform_admin_user())
    )
  );

drop policy if exists "owners_and_admins_can_manage_broadcast_config" on public.broadcast_configs;
create policy "owners_and_admins_can_manage_broadcast_config" on public.broadcast_configs
  for all to authenticated
  using (
    exists (
      select 1
      from public.tournaments t
      where t.id = tournament_id
        and (t.owner_id = auth.uid() or public.is_platform_admin_user())
    )
  )
  with check (
    exists (
      select 1
      from public.tournaments t
      where t.id = tournament_id
        and (t.owner_id = auth.uid() or public.is_platform_admin_user())
    )
  );

drop policy if exists "platform_admin_can_manage_sponsors" on public.sponsors;
create policy "platform_admin_can_manage_sponsors" on public.sponsors
  for all to authenticated
  using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

drop policy if exists "platform_admin_config_is_private" on public.platform_admin_config;
create policy "platform_admin_config_is_private" on public.platform_admin_config
  for all to authenticated
  using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());
-- END Trusted admin RLS migration 20261217020000

-- BEGIN Confirmed platform admin provisioning 20261217030000
do $$
declare
  admin_user_id uuid;
  matching_accounts integer;
  confirmed_accounts integer;
begin
  select
    count(*),
    count(*) filter (where email_confirmed_at is not null)
  into matching_accounts, confirmed_accounts
  from auth.users
  where lower(email) = 'info@promethean-games.com';

  if matching_accounts <> 1 or confirmed_accounts <> 1 then
    raise exception 'Expected exactly one Auth account for info@promethean-games.com with a confirmed email; found % matching account(s), % confirmed.',
      matching_accounts, confirmed_accounts;
  end if;

  select id
  into admin_user_id
  from auth.users
  where lower(email) = 'info@promethean-games.com'
    and email_confirmed_at is not null
  for update;

  if admin_user_id is null then
    raise exception 'Cannot provision platform admin: the info@promethean-games.com Auth account must have a confirmed email.';
  end if;

  insert into public.platform_admin_config (admin_email, is_active, verified_by, verified_at)
  values ('info@promethean-games.com', true, '20261217030000_provision_platform_admin', now())
  on conflict (admin_email) do update
  set is_active = true,
      verified_by = excluded.verified_by,
      verified_at = excluded.verified_at,
      updated_at = now();

  update auth.users
  set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
        'role', 'PLATFORM_ADMIN',
        'status', 'ACTIVE',
        'verified', true
      ),
      updated_at = now()
  where id = admin_user_id;

  insert into public.profiles (id, name, email, role, tier, status, verified)
  select
    id,
    coalesce(nullif(btrim(raw_user_meta_data ->> 'name'), ''), split_part(email, '@', 1)),
    email,
    'PLATFORM_ADMIN',
    'BASIC',
    'ACTIVE',
    true
  from auth.users
  where id = admin_user_id
  on conflict (id) do update
  set email = excluded.email,
      role = excluded.role,
      status = excluded.status,
      verified = excluded.verified,
      updated_at = now();
end;
$$;
-- END Confirmed platform admin provisioning 20261217030000

COMMIT;
