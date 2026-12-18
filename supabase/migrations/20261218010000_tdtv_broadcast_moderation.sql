begin;

-- Restrictions are separate from profiles and entitlements; no existing accounts are changed.
create table if not exists public.tdtv_channel_moderation (
  channel_id text primary key,
  state text not null check (state in ('INTERRUPTED', 'SUSPENDED', 'TERMINATED')),
  changed_at timestamptz not null default now()
);
create table if not exists public.tdtv_director_moderation (
  director_id uuid primary key references auth.users(id) on delete cascade,
  revoked boolean not null default true,
  changed_at timestamptz not null default now()
);
create table if not exists public.tdtv_moderation_audit (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_id uuid not null,
  director_id uuid not null,
  channel_id text not null,
  broadcast_id uuid not null,
  action text not null,
  reason text not null,
  previous_state jsonb not null,
  new_state jsonb not null
);
alter table public.tdtv_channel_moderation enable row level security;
alter table public.tdtv_director_moderation enable row level security;
alter table public.tdtv_moderation_audit enable row level security;
revoke all on public.tdtv_channel_moderation, public.tdtv_director_moderation,
  public.tdtv_moderation_audit from public, anon, authenticated;
grant select on public.tdtv_moderation_audit to authenticated;
drop policy if exists "trusted_admin_reads_tdtv_moderation_audit" on public.tdtv_moderation_audit;
create policy "trusted_admin_reads_tdtv_moderation_audit" on public.tdtv_moderation_audit
  for select to authenticated using (public.is_platform_admin_user());

-- Serialize restrictions and writes for the same director. Existing RPCs still own
-- their normal validation and optimistic concurrency checks.
create or replace function public.guard_tdtv_moderation()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('tdtv-moderation:' || new.owner_id::text, 0));
  if exists (select 1 from public.tdtv_director_moderation m where m.director_id = new.owner_id and m.revoked)
    or exists (select 1 from public.tdtv_channel_moderation m where m.channel_id = new.channel_id)
    or (tg_op = 'UPDATE' and exists (
      select 1 from public.tdtv_channel_moderation m where m.channel_id = old.channel_id
    )) then
    -- Moderation itself may only move a restricted row toward a non-live state.
    if tg_op = 'UPDATE' and new.status in ('INTERRUPTED', 'ENDED')
      and (to_jsonb(new) - array['status', 'ended_at', 'updated_at'])
        = (to_jsonb(old) - array['status', 'ended_at', 'updated_at']) then
      return new;
    end if;
    raise exception 'Broadcasting is restricted by platform moderation.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_tdtv_moderation() from public, anon, authenticated;
drop trigger if exists guard_tdtv_moderation on public.tdtv_broadcasts;
create trigger guard_tdtv_moderation before insert or update on public.tdtv_broadcasts
  for each row execute function public.guard_tdtv_moderation();

create or replace function public.authorize_tdtv_live_relay(p_channel_id text)
returns boolean language sql volatile security definer set search_path = public, pg_temp as $$
  select coalesce(public.can_manage_tdtv_broadcasts() and exists (
    select 1 from public.tdtv_broadcasts b
    where b.channel_id = p_channel_id and b.owner_id = auth.uid() and b.status = 'LIVE'
      and not exists (select 1 from public.tdtv_director_moderation m where m.director_id = b.owner_id and m.revoked)
      and not exists (select 1 from public.tdtv_channel_moderation m where m.channel_id = b.channel_id)
  ), false);
$$;
revoke all on function public.authorize_tdtv_live_relay(text) from public, anon, authenticated;
grant execute on function public.authorize_tdtv_live_relay(text) to authenticated;

create or replace function public.admin_list_tdtv_moderation()
returns table (broadcast_id uuid, channel_id text, title text, owner_id uuid, status text,
  channel_restriction text, director_revoked boolean, updated_at timestamptz)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  return query select b.broadcast_id, b.channel_id, b.title, b.owner_id, b.status,
    c.state, coalesce(m.revoked, false), b.updated_at
  from public.tdtv_broadcasts b
  left join public.tdtv_channel_moderation c on c.channel_id = b.channel_id
  left join public.tdtv_director_moderation m on m.director_id = b.owner_id
  order by b.updated_at desc;
end;
$$;
revoke all on function public.admin_list_tdtv_moderation() from public, anon, authenticated;
grant execute on function public.admin_list_tdtv_moderation() to authenticated;

create or replace function public.admin_moderate_tdtv_broadcast(p_broadcast_id uuid, p_action text, p_reason text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  b public.tdtv_broadcasts%rowtype;
  prior_channel text;
  prior_revoked boolean;
  next_channel text;
  next_revoked boolean;
  action text := upper(btrim(p_action));
  reason text := btrim(p_reason);
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if action is null or action not in ('INTERRUPT', 'TERMINATE', 'SUSPEND_CHANNEL', 'RESTORE_CHANNEL', 'REVOKE_DIRECTOR', 'RESTORE_DIRECTOR')
    or reason is null or length(reason) not between 3 and 1000 then
    raise exception 'A valid action and reason (3–1000 characters) are required.';
  end if;
  select * into b from public.tdtv_broadcasts where broadcast_id = p_broadcast_id;
  if not found then raise exception 'Broadcast not found.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('tdtv-moderation:' || b.owner_id::text, 0));
  select * into b from public.tdtv_broadcasts where broadcast_id = p_broadcast_id for update;
  if not found then raise exception 'Broadcast not found.'; end if;
  select state into prior_channel from public.tdtv_channel_moderation where channel_id = b.channel_id;
  select revoked into prior_revoked from public.tdtv_director_moderation where director_id = b.owner_id;
  prior_revoked := coalesce(prior_revoked, false);

  if action in ('INTERRUPT', 'TERMINATE', 'SUSPEND_CHANNEL') then
    next_channel := case action when 'INTERRUPT' then 'INTERRUPTED'
      when 'TERMINATE' then 'TERMINATED' else 'SUSPENDED' end;
    insert into public.tdtv_channel_moderation(channel_id, state)
      values (b.channel_id, next_channel)
      on conflict (channel_id) do update set state = excluded.state, changed_at = now();
  elsif action = 'RESTORE_CHANNEL' then
    delete from public.tdtv_channel_moderation where channel_id = b.channel_id;
    next_channel := null;
  else
    next_channel := prior_channel;
  end if;
  if action in ('REVOKE_DIRECTOR', 'RESTORE_DIRECTOR') then
    next_revoked := action = 'REVOKE_DIRECTOR';
    insert into public.tdtv_director_moderation(director_id, revoked)
      values (b.owner_id, next_revoked)
      on conflict (director_id) do update set revoked = excluded.revoked, changed_at = now();
  else
    next_revoked := prior_revoked;
  end if;

  if action in ('INTERRUPT', 'SUSPEND_CHANNEL', 'REVOKE_DIRECTOR', 'TERMINATE') then
    update public.tdtv_broadcasts x set
      status = case when action = 'TERMINATE' and x.broadcast_id = b.broadcast_id then 'ENDED' else 'INTERRUPTED' end,
      ended_at = case when action = 'TERMINATE' and x.broadcast_id = b.broadcast_id then coalesce(x.ended_at, now()) else x.ended_at end,
      updated_at = clock_timestamp()
    where (x.broadcast_id = b.broadcast_id or (action = 'REVOKE_DIRECTOR' and x.owner_id = b.owner_id))
      and (x.status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED')
        or (action = 'TERMINATE' and x.broadcast_id = b.broadcast_id and x.status = 'CANCELLED'));
    update public.tdtv_broadcast_directory d set
      status = x.status, ended_at = x.ended_at, updated_at = x.updated_at
    from public.tdtv_broadcasts x
    where d.broadcast_id = x.broadcast_id
      and (x.broadcast_id = b.broadcast_id or (action = 'REVOKE_DIRECTOR' and x.owner_id = b.owner_id));
  end if;
  insert into public.tdtv_moderation_audit(actor_id, director_id, channel_id, broadcast_id, action, reason, previous_state, new_state)
  values (auth.uid(), b.owner_id, b.channel_id, b.broadcast_id, action, reason,
    jsonb_build_object('channel_restriction', prior_channel, 'director_revoked', prior_revoked, 'broadcast_status', b.status),
    jsonb_build_object('channel_restriction', next_channel, 'director_revoked', next_revoked,
      'broadcast_status', (select status from public.tdtv_broadcasts where broadcast_id = b.broadcast_id)));
end;
$$;
revoke all on function public.admin_moderate_tdtv_broadcast(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_moderate_tdtv_broadcast(uuid, text, text) to authenticated;

commit;
