-- Additive billing storage. No existing profile or Auth data is changed.
begin;

create table public.stripe_customers (
  user_id uuid primary key references auth.users(id) on delete restrict,
  stripe_customer_id text not null unique,
  livemode boolean not null,
  baseline_tier public.subscription_tier not null default 'BASIC',
  last_applied_tier public.subscription_tier,
  sync_generation bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, stripe_customer_id, livemode)
);

create table public.stripe_subscriptions (
  stripe_subscription_id text primary key,
  user_id uuid not null references auth.users(id) on delete restrict,
  stripe_customer_id text not null,
  stripe_price_id text not null,
  tier public.subscription_tier not null check (tier in ('PRO_PLUS', 'VENUE')),
  status text not null,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  cancel_at timestamptz,
  canceled_at timestamptz,
  last_payment_failure_at timestamptz,
  livemode boolean not null,
  updated_at timestamptz not null default now(),
  foreign key (user_id, stripe_customer_id, livemode)
    references public.stripe_customers(user_id, stripe_customer_id, livemode) on delete restrict
);
create index stripe_subscriptions_user_id_idx on public.stripe_subscriptions(user_id);

create table public.stripe_webhook_events (
  stripe_event_id text primary key,
  event_type text not null,
  stripe_created_at timestamptz not null,
  livemode boolean not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create table public.stripe_subscription_sync_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete restrict,
  stripe_subscription_id text,
  stripe_event_id text,
  source text not null,
  status text not null,
  detail text,
  created_at timestamptz not null default now()
);
create index stripe_subscription_sync_history_user_id_idx
  on public.stripe_subscription_sync_history(user_id, created_at desc);

create table public.stripe_checkout_attempts (
  user_id uuid primary key references auth.users(id) on delete restrict,
  attempt_id uuid not null unique,
  tier public.subscription_tier not null check (tier in ('PRO_PLUS', 'VENUE')),
  stripe_session_id text unique,
  created_at timestamptz not null default now()
);

alter table public.stripe_customers enable row level security;
alter table public.stripe_subscriptions enable row level security;
alter table public.stripe_webhook_events enable row level security;
alter table public.stripe_subscription_sync_history enable row level security;
alter table public.stripe_checkout_attempts enable row level security;

revoke all on public.stripe_customers, public.stripe_subscriptions,
  public.stripe_webhook_events, public.stripe_subscription_sync_history, public.stripe_checkout_attempts
  from public, anon, authenticated;

grant select on public.stripe_subscriptions to authenticated;
grant all on public.stripe_customers, public.stripe_subscriptions,
  public.stripe_webhook_events, public.stripe_subscription_sync_history, public.stripe_checkout_attempts to service_role;
revoke all on sequence public.stripe_subscription_sync_history_id_seq from public, anon, authenticated;
grant usage, select on sequence public.stripe_subscription_sync_history_id_seq to service_role;

create policy "users_and_trusted_admin_read_billing_subscriptions"
  on public.stripe_subscriptions for select to authenticated
  using (auth.uid() = user_id or public.is_platform_admin_user());

create function public.stripe_reserve_checkout(p_user_id uuid, p_tier public.subscription_tier)
returns table(user_id uuid, attempt_id uuid, tier public.subscription_tier,
  stripe_session_id text, created_at timestamptz, selection_matches boolean)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_tier is null or p_tier not in ('PRO_PLUS', 'VENUE') then raise exception 'Invalid checkout tier'; end if;
  insert into public.stripe_checkout_attempts (user_id, attempt_id, tier)
    values (p_user_id, gen_random_uuid(), p_tier) on conflict on constraint stripe_checkout_attempts_pkey do nothing;
  return query select a.user_id, a.attempt_id, a.tier, a.stripe_session_id, a.created_at, a.tier = p_tier
    from public.stripe_checkout_attempts a where a.user_id = p_user_id;
end;
$$;

-- Only call after Stripe confirms that the identified session is expired.
create function public.stripe_replace_checkout(
  p_user_id uuid, p_attempt_id uuid, p_session_id text, p_tier public.subscription_tier
)
returns setof public.stripe_checkout_attempts
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_tier is null or p_tier not in ('PRO_PLUS', 'VENUE') or p_session_id is null then
    raise exception 'Invalid checkout replacement';
  end if;
  return query update public.stripe_checkout_attempts a
    set attempt_id = gen_random_uuid(), tier = p_tier, stripe_session_id = null, created_at = now()
    where a.user_id = p_user_id and a.attempt_id = p_attempt_id and a.stripe_session_id = p_session_id
    returning a.*;
end;
$$;

create function public.stripe_reserve_sync(p_customer_id text, p_livemode boolean)
returns table(user_id uuid, livemode boolean, generation bigint)
language sql security definer set search_path = public, pg_temp as $$
  update public.stripe_customers c set sync_generation = c.sync_generation + 1
  where c.stripe_customer_id = p_customer_id and p_livemode is not null and c.livemode = p_livemode
  returning c.user_id, c.livemode, c.sync_generation;
$$;

create function public.stripe_apply_sync(
  p_user_id uuid, p_customer_id text, p_generation bigint, p_livemode boolean, p_subscriptions jsonb,
  p_event jsonb, p_source text
)
returns text language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  c public.stripe_customers;
  entry jsonb;
  chosen public.subscription_tier;
  final_tier public.subscription_tier;
  current_tier public.subscription_tier;
  profile_role public.user_role;
  event_id text;
  inserted integer;
begin
  select * into strict c from public.stripe_customers where user_id = p_user_id for update;
  if c.stripe_customer_id is distinct from p_customer_id or c.sync_generation is distinct from p_generation then
    raise exception 'Stale or invalid billing synchronization';
  end if;
  if p_livemode is null or c.livemode is distinct from p_livemode then
    raise exception 'Stripe mode mismatch';
  end if;
  if p_source is null or p_source not in ('webhook', 'customer', 'test')
    or (p_source = 'webhook' and p_event is null) then
    raise exception 'Invalid synchronization source';
  end if;
  if jsonb_typeof(p_subscriptions) is distinct from 'array' then raise exception 'Invalid subscriptions'; end if;
  if p_event is not null and (
    jsonb_typeof(p_event) is distinct from 'object'
    or jsonb_typeof(p_event->'livemode') is distinct from 'boolean'
    or (p_event->>'livemode')::boolean is distinct from p_livemode
    or p_event->>'customer' is distinct from p_customer_id
    or coalesce(p_event->>'id', '') !~ '^evt_[A-Za-z0-9]+$'
    or coalesce(p_event->>'type', '') = ''
    or jsonb_typeof(p_event->'created') is distinct from 'number'
  ) then raise exception 'Invalid webhook event mode or customer'; end if;
  for entry in select value from jsonb_array_elements(p_subscriptions) loop
    if jsonb_typeof(entry) is distinct from 'object'
      or jsonb_typeof(entry->'livemode') is distinct from 'boolean'
      or (entry->>'livemode')::boolean is distinct from p_livemode
      or entry->>'customer' is distinct from p_customer_id
      or coalesce(entry->>'id', '') !~ '^sub_[A-Za-z0-9]+$'
      or coalesce(entry->>'price_id', '') = ''
      or coalesce(entry->>'tier', '') not in ('PRO_PLUS', 'VENUE')
      or coalesce(entry->>'status', '') = ''
      or jsonb_typeof(entry->'entitled') is distinct from 'boolean'
      or jsonb_typeof(entry->'cancel_at_period_end') is distinct from 'boolean'
      or jsonb_typeof(entry->'current_period_start') is distinct from 'number'
      or jsonb_typeof(entry->'current_period_end') is distinct from 'number'
    then raise exception 'Invalid subscription mode, customer, or data'; end if;
  end loop;
  if p_event is not null then
    event_id := p_event->>'id';
    insert into public.stripe_webhook_events (stripe_event_id, event_type, stripe_created_at, livemode, processed_at)
      values (event_id, p_event->>'type', to_timestamp((p_event->>'created')::bigint), c.livemode, now())
      on conflict (stripe_event_id) do nothing;
    get diagnostics inserted = row_count;
    if inserted = 0 then return 'duplicate'; end if;
  end if;
  for entry in select value from jsonb_array_elements(p_subscriptions) loop
    insert into public.stripe_subscriptions (
      stripe_subscription_id, user_id, stripe_customer_id, stripe_price_id, tier, status,
      current_period_start, current_period_end, cancel_at_period_end, cancel_at, canceled_at, livemode
    ) values (
      entry->>'id', p_user_id, p_customer_id, entry->>'price_id',
      (entry->>'tier')::public.subscription_tier, entry->>'status',
      to_timestamp((entry->>'current_period_start')::bigint), to_timestamp((entry->>'current_period_end')::bigint),
      (entry->>'cancel_at_period_end')::boolean, to_timestamp((entry->>'cancel_at')::bigint),
      to_timestamp((entry->>'canceled_at')::bigint), c.livemode
    ) on conflict (stripe_subscription_id) do update set
      stripe_price_id = excluded.stripe_price_id, tier = excluded.tier, status = excluded.status,
      current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end, cancel_at = excluded.cancel_at,
      canceled_at = excluded.canceled_at, updated_at = now()
      where public.stripe_subscriptions.user_id = p_user_id
        and public.stripe_subscriptions.stripe_customer_id = p_customer_id;
    if not found then raise exception 'Subscription ownership mismatch'; end if;
    if (entry->>'entitled')::boolean then
      if chosen is not null then raise exception 'Multiple entitled subscriptions require review'; end if;
      chosen := (entry->>'tier')::public.subscription_tier;
    end if;
  end loop;
  if p_event->>'type' = 'invoice.payment_failed' then
    update public.stripe_subscriptions set
      last_payment_failure_at = greatest(last_payment_failure_at, to_timestamp((p_event->>'created')::bigint))
    where user_id = p_user_id and stripe_customer_id = p_customer_id
      and status not in ('canceled', 'incomplete_expired');
  end if;
  select role, tier into strict profile_role, current_tier from public.profiles where id = p_user_id for update;
  if profile_role <> 'PLATFORM_ADMIN'
    and current_tier is distinct from coalesce(c.last_applied_tier, c.baseline_tier) then
    c.baseline_tier := current_tier;
  end if;
  final_tier := c.baseline_tier;
  if chosen = 'VENUE' then final_tier := 'VENUE';
  elsif chosen = 'PRO_PLUS' and final_tier <> 'VENUE' then final_tier := 'PRO_PLUS'; end if;
  if profile_role <> 'PLATFORM_ADMIN' then
    update public.profiles set tier = final_tier, updated_at = now() where id = p_user_id;
    update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
      || jsonb_build_object('tier', final_tier::text), updated_at = now() where id = p_user_id;
    update public.stripe_customers set baseline_tier = c.baseline_tier, last_applied_tier = final_tier
      where user_id = p_user_id;
  end if;
  insert into public.stripe_subscription_sync_history (user_id, stripe_event_id, source, status, detail)
    values (p_user_id, event_id, p_source, 'completed', final_tier::text);
  return 'applied';
end;
$$;

revoke all on function public.stripe_reserve_checkout(uuid, public.subscription_tier),
  public.stripe_replace_checkout(uuid, uuid, text, public.subscription_tier),
  public.stripe_reserve_sync(text, boolean), public.stripe_apply_sync(uuid, text, bigint, boolean, jsonb, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.stripe_reserve_checkout(uuid, public.subscription_tier),
  public.stripe_replace_checkout(uuid, uuid, text, public.subscription_tier),
  public.stripe_reserve_sync(text, boolean), public.stripe_apply_sync(uuid, text, bigint, boolean, jsonb, jsonb, text)
  to service_role;

commit;
