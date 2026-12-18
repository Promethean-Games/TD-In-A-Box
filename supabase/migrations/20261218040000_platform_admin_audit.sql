begin;

create table if not exists public.platform_admin_audit_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  request_id text not null default gen_random_uuid()::text,
  actor_id uuid references auth.users(id) on delete set null,
  event_category text not null check (event_category in (
    'channel', 'tournament', 'player', 'subscription', 'advertising',
    'moderation', 'settings', 'access', 'system'
  )),
  action text not null check (length(action) between 1 and 120),
  entity_type text not null check (length(entity_type) between 1 and 80),
  entity_id text,
  outcome text not null default 'success' check (outcome in ('success', 'failure')),
  reason text,
  previous_values jsonb not null default '{}'::jsonb,
  new_values jsonb not null default '{}'::jsonb
);

alter table public.platform_admin_audit_events
  add column if not exists request_id text;
update public.platform_admin_audit_events
  set request_id = gen_random_uuid()::text
  where request_id is null;
alter table public.platform_admin_audit_events
  alter column request_id set default gen_random_uuid()::text,
  alter column request_id set not null;

create index if not exists platform_admin_audit_events_occurred_at_idx
  on public.platform_admin_audit_events (occurred_at desc, id desc);
create index if not exists platform_admin_audit_events_request_id_idx
  on public.platform_admin_audit_events (request_id);
create index if not exists platform_admin_audit_events_actor_id_idx
  on public.platform_admin_audit_events (actor_id, occurred_at desc);
create index if not exists platform_admin_audit_events_category_idx
  on public.platform_admin_audit_events (event_category, occurred_at desc);
create index if not exists platform_admin_audit_events_entity_idx
  on public.platform_admin_audit_events (entity_type, entity_id, occurred_at desc);

alter table public.platform_admin_audit_events enable row level security;
revoke all on public.platform_admin_audit_events from public, anon, authenticated;
grant select on public.platform_admin_audit_events to authenticated;

drop policy if exists "trusted_admin_reads_platform_admin_audit_events"
  on public.platform_admin_audit_events;
create policy "trusted_admin_reads_platform_admin_audit_events"
  on public.platform_admin_audit_events for select to authenticated
  using (public.is_platform_admin_user());

create or replace function public.append_platform_admin_audit_event(
  p_event_category text,
  p_action text,
  p_entity_type text,
  p_entity_id text,
  p_outcome text,
  p_reason text,
  p_previous_values jsonb,
  p_new_values jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  request_headers jsonb;
  correlation_id text;
begin
  if not public.is_platform_admin_user() then
    raise exception 'Trusted platform administrator required.';
  end if;
  if p_event_category is null or p_event_category not in (
      'channel', 'tournament', 'player', 'subscription', 'advertising',
      'moderation', 'settings', 'access', 'system'
    )
    or p_action is null or length(p_action) not between 1 and 120
    or p_entity_type is null or length(p_entity_type) not between 1 and 80
    or p_outcome is null or p_outcome not in ('success', 'failure')
    or (p_reason is not null and length(p_reason) > 1000) then
    raise exception 'Invalid platform audit event.';
  end if;

  request_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  correlation_id := coalesce(
    nullif(request_headers ->> 'x-request-id', ''),
    nullif(request_headers ->> 'x-correlation-id', '')
  );
  if correlation_id is null or length(correlation_id) > 128 then
    correlation_id := gen_random_uuid()::text;
  end if;

  insert into public.platform_admin_audit_events (
    request_id, actor_id, event_category, action, entity_type, entity_id,
    outcome, reason, previous_values, new_values
  ) values (
    correlation_id, auth.uid(), p_event_category, p_action, p_entity_type, p_entity_id,
    p_outcome, p_reason, coalesce(p_previous_values, '{}'::jsonb), coalesce(p_new_values, '{}'::jsonb)
  );
end;
$$;
revoke all on function public.append_platform_admin_audit_event(
  text, text, text, text, text, text, jsonb, jsonb
) from public, anon, authenticated;

create or replace function public.reject_platform_admin_audit_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'Platform audit events are append-only.';
end;
$$;
revoke all on function public.reject_platform_admin_audit_mutation() from public, anon, authenticated;
drop trigger if exists reject_platform_admin_audit_update on public.platform_admin_audit_events;
create trigger reject_platform_admin_audit_update
  before update or delete on public.platform_admin_audit_events
  for each row execute function public.reject_platform_admin_audit_mutation();

create or replace function public.append_tdtv_moderation_admin_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.append_platform_admin_audit_event(
    'moderation',
    new.action,
    'tdtv_broadcast',
    new.broadcast_id::text,
    'success',
    new.reason,
    jsonb_build_object(
      'channel_id', new.channel_id,
      'director_id', new.director_id,
      'state', new.previous_state
    ),
    jsonb_build_object(
      'channel_id', new.channel_id,
      'director_id', new.director_id,
      'state', new.new_state
    )
  );
  return new;
end;
$$;

revoke all on function public.append_tdtv_moderation_admin_audit() from public, anon, authenticated;
drop trigger if exists append_tdtv_moderation_admin_audit on public.tdtv_moderation_audit;
create trigger append_tdtv_moderation_admin_audit
  after insert on public.tdtv_moderation_audit
  for each row execute function public.append_tdtv_moderation_admin_audit();

-- Channel rows are currently provisioned outside the web client. Expose them
-- to the trusted administrator for inspection without enabling browser writes.
alter table public.channels enable row level security;
grant select on public.channels to authenticated;
drop policy if exists "trusted_admin_reads_platform_channels" on public.channels;
create policy "trusted_admin_reads_platform_channels" on public.channels
  for select to authenticated using (public.is_platform_admin_user());

commit;
