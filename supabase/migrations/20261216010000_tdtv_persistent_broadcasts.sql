create table if not exists public.tdtv_broadcasts (
  broadcast_id uuid not null default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  tournament_id text not null check (length(btrim(tournament_id)) between 1 and 100),
  channel_id text not null unique check (length(btrim(channel_id)) between 1 and 64),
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
  on conflict (owner_id, tournament_id) do update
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
  on conflict (channel_id) do update set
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
  where b.owner_id = auth.uid() and b.channel_id = broadcast_row.channel_id
  returning b.* into broadcast_row;

  update public.tdtv_broadcast_directory d
  set status = broadcast_row.status,
      started_at = broadcast_row.started_at,
      ended_at = broadcast_row.ended_at,
      heartbeat_at = broadcast_row.heartbeat_at,
      updated_at = broadcast_row.updated_at
  where d.channel_id = broadcast_row.channel_id;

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
  order by b.updated_at desc;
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
