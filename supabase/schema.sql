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
