begin;

create table if not exists public.platform_admin_audit_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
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

create index if not exists platform_admin_audit_events_occurred_at_idx
  on public.platform_admin_audit_events (occurred_at desc, id desc);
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

create or replace function public.append_tdtv_moderation_admin_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.platform_admin_audit_events (
    actor_id, event_category, action, entity_type, entity_id, outcome,
    reason, previous_values, new_values
  ) values (
    new.actor_id,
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
