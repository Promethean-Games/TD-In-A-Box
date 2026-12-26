begin;

-- This registry retains public broadcast identifiers, including identifiers that
-- predate the UUID-based channels table. Owners are retained after account deletion.
create table public.tdtv_channel_identities (
  id uuid primary key default gen_random_uuid(),
  channel_id text not null unique check (length(btrim(channel_id)) between 1 and 64),
  channel_number text not null check (channel_number ~ '^[0-9]{1,12}$' and channel_number ~ '[1-9]'),
  number_key bigint generated always as (channel_number::bigint) stored unique,
  owner_id uuid not null,
  channel_type text not null check (channel_type in ('TD', 'VENUE', 'LEGACY')),
  created_at timestamptz not null default now()
);
alter table public.tdtv_channel_identities enable row level security;
revoke all on public.tdtv_channel_identities from public, anon, authenticated;

do $$
begin
  if exists (
    select 1 from public.tdtv_broadcasts
    where channel_id is null or length(btrim(channel_id)) not between 1 and 64
      or channel_id <> btrim(channel_id)
      or lower(btrim(channel_id)) in ('channel-00-loop', 'channel-tdtv', 'channel-info')
      or channel_number is null or channel_number !~ '^[0-9]{1,12}$'
      or channel_number !~ '[1-9]' or owner_id is null
  ) then
    raise exception 'Conflicting historical TDTV channel identities require manual review before migration.';
  end if;
  if exists (
    select 1 from public.tdtv_broadcasts group by channel_id
    having count(distinct channel_number::bigint) > 1 or count(distinct owner_id) > 1
  ) or exists (
    select 1 from public.tdtv_broadcasts group by channel_number::bigint
    having count(distinct channel_id) > 1
  ) then
    raise exception 'Conflicting historical TDTV channel identities require manual review before migration.';
  end if;
end;
$$;

insert into public.tdtv_channel_identities (channel_id, channel_number, owner_id, channel_type)
select distinct on (channel_id) channel_id, channel_number, owner_id, 'LEGACY'
from public.tdtv_broadcasts order by channel_id, created_at, broadcast_id;

-- UUID channel records are the existing authoritative venue ownership source.
do $$
begin
  if (select count(*) from pg_attribute where attrelid = 'public.channels'::regclass
      and attname in ('id', 'number', 'owner_id', 'owner_type') and not attisdropped) <> 4 then
    raise exception 'The existing channels table has an incompatible definition.';
  end if;
  if exists (select 1 from public.channels c where c.number is null or c.number < 1 or c.number > 100
      or c.owner_type is distinct from 'VENUE' or c.owner_id is null) then
    raise exception 'Existing channel ownership or number is ambiguous; review before migration.';
  end if;
  if exists (select 1 from public.channels c join public.tdtv_channel_identities i
      on i.channel_id = c.id::text or i.number_key = c.number
      where i.channel_id <> c.id::text or i.number_key <> c.number
        or not exists (select 1 from public.profiles p where p.id = i.owner_id
          and p.role::text = 'VENUE_ADMIN' and c.owner_id::text = any(p.venue_ids))) then
    raise exception 'Existing venue and broadcast channel identities overlap; review before migration.';
  end if;
  update public.tdtv_channel_identities i set owner_id = c.owner_id, channel_type = 'VENUE'
    from public.channels c where i.channel_id = c.id::text and i.number_key = c.number;
  insert into public.tdtv_channel_identities(channel_id, channel_number, owner_id, channel_type)
    select c.id::text, lpad(c.number::text, 3, '0'), c.owner_id, 'VENUE' from public.channels c
    where not exists (select 1 from public.tdtv_channel_identities i where i.channel_id = c.id::text);
end;
$$;

create function public.owns_tdtv_channel(p_owner uuid, p_type text, p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_type = 'VENUE' then exists (
    select 1 from public.profiles p where p.id = p_user and p.role::text = 'VENUE_ADMIN'
      and p.status::text = 'ACTIVE' and p_owner::text = any(p.venue_ids)
  ) else p_owner = p_user end;
$$;
revoke all on function public.owns_tdtv_channel(uuid, text, uuid) from public, anon, authenticated;

create function public.protect_tdtv_channel_identity()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'TDTV channel identities and numbers are permanent.';
end;
$$;
create trigger protect_tdtv_channel_identity before update or delete on public.tdtv_channel_identities
  for each row execute function public.protect_tdtv_channel_identity();
revoke all on function public.protect_tdtv_channel_identity() from public, anon, authenticated;

create function public.guard_venue_channel_identity()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare existing public.tdtv_channel_identities%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('tdtv-identity-registry', 0));
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.number is distinct from old.number
      or new.owner_type is distinct from old.owner_type
      or (new.owner_id is distinct from old.owner_id and new.owner_id is not null) then
      raise exception 'Channel identity, number, and ownership are permanent.';
    end if;
    return new;
  end if;
  if new.number is null or new.number not between 1 and 100
    or new.owner_type is distinct from 'VENUE' or new.owner_id is null then
    raise exception 'A venue channel needs an authoritative venue owner and a number from 1 through 100.';
  end if;
  select * into existing from public.tdtv_channel_identities c where c.channel_id = new.id::text;
  if found then
    if existing.number_key <> new.number or existing.owner_id <> new.owner_id or existing.channel_type <> 'VENUE' then
      raise exception 'This channel identifier is permanently reserved for another assignment.';
    end if;
  else
    if exists (select 1 from public.tdtv_channel_identities c where c.number_key = new.number) then
      raise exception 'This channel number is permanently reserved.';
    end if;
    insert into public.tdtv_channel_identities(channel_id, channel_number, owner_id, channel_type)
      values (new.id::text, lpad(new.number::text, 3, '0'), new.owner_id, 'VENUE');
  end if;
  return new;
end;
$$;
create trigger guard_venue_channel_identity before insert or update of id, number, owner_id, owner_type
  on public.channels for each row execute function public.guard_venue_channel_identity();
revoke all on function public.guard_venue_channel_identity() from public, anon, authenticated;

create function public.resolve_tdtv_channel(
  p_channel_id text default null, p_channel_number text default null, p_tournament_id text default null
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  requested_id text := nullif(btrim(p_channel_id), '');
  requested_number text := nullif(btrim(p_channel_number), '');
  tournament_key text := nullif(btrim(p_tournament_id), '');
  chosen public.tdtv_channel_identities%rowtype;
  existing_channel text;
  existing_admin_assignment boolean;
  owner_count integer;
  next_number integer;
  profile_role text;
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active TD or Venue Admin with the required TDTV entitlement is required.';
  end if;
  if requested_id is not null and (length(requested_id) > 64
      or lower(requested_id) in ('channel-00-loop', 'channel-tdtv', 'channel-info')) then
    raise exception 'Channel 00 is reserved for the system lobby.';
  end if;
  if requested_number is not null and (requested_number !~ '^[0-9]{1,12}$'
      or requested_number !~ '[1-9]') then
    raise exception 'Channel 00 is reserved for the system lobby; enter a valid nonzero channel number.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('tdtv-identity-registry', 0));
  if tournament_key is not null then
    select b.channel_id, b.admin_assigned_channel into existing_channel, existing_admin_assignment from public.tdtv_broadcasts b
      where b.owner_id = auth.uid() and b.tournament_id = tournament_key;
    if existing_channel is not null then
      select * into chosen from public.tdtv_channel_identities c where c.channel_id = existing_channel;
      if not found then raise exception 'Existing broadcast channel identity is missing; contact an administrator.'; end if;
      if not public.owns_tdtv_channel(chosen.owner_id, chosen.channel_type, auth.uid()) then
        raise exception 'This channel is no longer assigned to your account. Contact an administrator.';
      end if;
      if requested_id is not null and exists (
        select 1 from public.tdtv_channel_identities c where c.channel_id = requested_id and c.channel_id <> chosen.channel_id
      ) then
        if existing_admin_assignment then
          raise exception 'This channel was assigned by the platform administrator. Reload the broadcast before continuing.';
        end if;
        raise exception 'This tournament is already assigned to another channel. Reload the broadcast.';
      end if;
    end if;
  end if;

  if chosen.id is null and requested_id is not null then
    select * into chosen from public.tdtv_channel_identities c where c.channel_id = requested_id;
    if found and not public.owns_tdtv_channel(chosen.owner_id, chosen.channel_type, auth.uid()) then
      raise exception 'This channel belongs to another account. Contact an administrator.';
    end if;
  end if;
  if chosen.id is null then
    select count(*) into owner_count from public.tdtv_channel_identities c
      where public.owns_tdtv_channel(c.owner_id, c.channel_type, auth.uid());
    if owner_count > 1 then
      raise exception 'Multiple channel assignments exist for this account. Select the existing channel or contact an administrator.';
    elsif owner_count = 1 then
      select * into chosen from public.tdtv_channel_identities c
        where public.owns_tdtv_channel(c.owner_id, c.channel_type, auth.uid());
    end if;
  end if;

  if chosen.id is not null then
    if requested_id = chosen.channel_id and requested_number is not null
      and requested_number::bigint <> chosen.number_key then
      raise exception 'This channel already has a different permanent number. Reload the channel.';
    end if;
    return jsonb_build_object('channel_id', chosen.channel_id, 'channel_number', chosen.channel_number,
      'channel_type', chosen.channel_type, 'owner_id', chosen.owner_id);
  end if;

  select p.role::text into profile_role from public.profiles p where p.id = auth.uid();
  if profile_role is distinct from 'TD' then
    raise exception 'No authoritative channel assignment found. Contact an administrator to establish venue ownership.';
  end if;
  if requested_number is not null and (requested_number::bigint < 1000 or requested_number::bigint > 5000) then
    raise exception 'New director channels must use numbers 1000 through 5000.';
  end if;
  if requested_number is not null then
    next_number := requested_number::integer;
    if exists (select 1 from public.tdtv_channel_identities where number_key = next_number) then
      raise exception 'This channel number is permanently reserved. Reload your channel assignment.';
    end if;
  else
    select n into next_number from generate_series(1000, 5000) n
      where not exists (select 1 from public.tdtv_channel_identities c where c.number_key = n)
      order by n limit 1;
    if next_number is null then raise exception 'No TDTV director channel numbers are available.'; end if;
  end if;
  insert into public.tdtv_channel_identities (channel_id, channel_number, owner_id, channel_type)
    values (coalesce(requested_id, 'channel-' || gen_random_uuid()::text),
      coalesce(requested_number, next_number::text), auth.uid(), 'TD')
    returning * into chosen;
  return jsonb_build_object('channel_id', chosen.channel_id, 'channel_number', chosen.channel_number,
    'channel_type', chosen.channel_type, 'owner_id', chosen.owner_id);
end;
$$;
revoke all on function public.resolve_tdtv_channel(text, text, text) from public, anon, authenticated;
grant execute on function public.resolve_tdtv_channel(text, text, text) to authenticated;

create function public.list_my_tdtv_channels()
returns setof jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active TD or Venue Admin with the required TDTV entitlement is required.';
  end if;
  return query select jsonb_build_object('channel_id', c.channel_id, 'channel_number', c.channel_number,
      'channel_type', c.channel_type, 'owner_id', c.owner_id)
    from public.tdtv_channel_identities c
    where public.owns_tdtv_channel(c.owner_id, c.channel_type, auth.uid())
    order by c.number_key, c.channel_id;
end;
$$;
revoke all on function public.list_my_tdtv_channels() from public, anon, authenticated;
grant execute on function public.list_my_tdtv_channels() to authenticated;

-- Administrative reassignment reserves a new identity but never releases the old one.
create function public.guard_tdtv_broadcast_identity()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  identity_row public.tdtv_channel_identities%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('tdtv-identity-registry', 0));
  select * into identity_row from public.tdtv_channel_identities c where c.channel_id = new.channel_id;
  if not found and tg_op = 'UPDATE' and public.is_platform_admin_user() and new.admin_assigned_channel then
    if new.channel_number !~ '^[0-9]{1,12}$' or new.channel_number !~ '[1-9]' then
      raise exception 'Enter a valid nonzero channel number.';
    end if;
    if exists (select 1 from public.tdtv_channel_identities c where c.number_key = new.channel_number::bigint) then
      raise exception 'This channel number is permanently reserved for another channel.';
    end if;
    insert into public.tdtv_channel_identities(channel_id, channel_number, owner_id, channel_type)
      values (new.channel_id, new.channel_number, new.owner_id, 'LEGACY')
      returning * into identity_row;
  end if;
  if identity_row.id is null or not public.owns_tdtv_channel(identity_row.owner_id, identity_row.channel_type, new.owner_id)
    or new.channel_number !~ '^[0-9]{1,12}$'
    or identity_row.number_key <> new.channel_number::bigint then
    raise exception 'Broadcast channel does not match a permanent owned channel assignment.';
  end if;
  return new;
end;
$$;
create trigger guard_tdtv_broadcast_identity before insert or update of channel_id, channel_number, owner_id
  on public.tdtv_broadcasts for each row execute function public.guard_tdtv_broadcast_identity();
revoke all on function public.guard_tdtv_broadcast_identity() from public, anon, authenticated;

-- Resolve before lifecycle code acquires its channel lock; retain lifecycle logic.
do $patch$
declare
  target regprocedure;
  definition text;
  marker text;
  replacement text;
begin
  foreach target in array array[
    'public.publish_tdtv_broadcast(jsonb)'::regprocedure,
    'public.go_live_tdtv_broadcast(jsonb)'::regprocedure,
    'public.go_live_standalone_match(jsonb)'::regprocedure
  ] loop
    definition := replace(pg_get_functiondef(target), E'\r\n', E'\n');
    marker := E'begin\n  if auth.uid() is null';
    replacement := E'begin\n  if auth.uid() is null';
    if strpos(definition, marker) = 0 then
      raise exception 'Unexpected TDTV publication function definition: %', target;
    end if;
    -- Place resolution after the authorization block and before validation/locks.
    marker := E'  if jsonb_typeof(p_payload)';
    if target = 'public.publish_tdtv_broadcast(jsonb)'::regprocedure then
      marker := E'  if p_payload is null or jsonb_typeof(p_payload)';
    end if;
    if strpos(definition, marker) = 0 or strpos(replace(definition, marker, ''), marker) <> 0 then
      raise exception 'Unexpected TDTV payload validation in %', target;
    end if;
    replacement := E'  if jsonb_typeof(p_payload) = ''object'' then\n'
      || E'    p_payload := p_payload || (public.resolve_tdtv_channel(p_payload->>''channel_id'', p_payload->>''channel_number'', p_payload->>''tournament_id'') - ''channel_type'' - ''owner_id'');\n';
    if target <> 'public.publish_tdtv_broadcast(jsonb)'::regprocedure then
      replacement := replacement || E'    channel_key := p_payload->>''channel_id'';\n';
    end if;
    replacement := replacement || E'  end if;\n' || marker;
    definition := replace(definition, marker, replacement);
    execute definition;
  end loop;
end;
$patch$;

-- Keep the global lock order consistent with publication when admins reassign.
do $patch$
declare definition text := replace(pg_get_functiondef('public.admin_assign_tdtv_broadcast(uuid,text,text,timestamptz)'::regprocedure), E'\r\n', E'\n');
  marker text := E'  select b.* into existing from public.tdtv_broadcasts b where b.broadcast_id = p_broadcast_id;';
begin
  if strpos(definition, marker) = 0 or strpos(replace(definition, marker, ''), marker) <> 0 then
    raise exception 'Unexpected administrative assignment function definition.';
  end if;
  execute replace(definition, marker, E'  perform pg_advisory_xact_lock(hashtextextended(''tdtv-identity-registry'', 0));\n' || marker);
end;
$patch$;

commit;
