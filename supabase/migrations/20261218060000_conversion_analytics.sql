begin;

create table public.director_conversion_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_name text not null,
  page text not null,
  feature text not null,
  event_key text not null,
  occurred_at timestamptz not null default now(),
  unique (user_id, event_name, event_key)
);
create index director_conversion_events_reporting_idx on public.director_conversion_events (occurred_at, event_name);
alter table public.director_conversion_events enable row level security;
revoke all on public.director_conversion_events from public, anon, authenticated;
revoke all on sequence public.director_conversion_events_id_seq from public, anon, authenticated;

create function public.record_director_conversion(p_event text, p_page text, p_feature text, p_key uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id = auth.uid() and role in ('TD', 'VENUE_ADMIN') and status = 'ACTIVE'
  ) then raise exception 'Active director required'; end if;
  if p_event not in ('welcome_modal_viewed', 'upgrade_button_clicked', 'premium_feature_clicked', 'upgrade_modal_viewed', 'pricing_page_viewed')
    or p_page not in ('dashboard', 'tournament', 'account', 'navigation')
    or p_feature not in ('general', 'instant_replay', 'broadcast', 'branding', 'sponsors', 'multi_camera', 'templates', 'formats', 'pricing')
    or p_key is null then raise exception 'Invalid conversion event'; end if;
  insert into public.director_conversion_events(user_id, event_name, page, feature, event_key)
    values (auth.uid(), p_event, p_page, p_feature,
      case when p_event = 'welcome_modal_viewed' then 'once' else p_key::text end)
    on conflict do nothing;
end;
$$;
revoke all on function public.record_director_conversion(text, text, text, uuid) from public, anon;
grant execute on function public.record_director_conversion(text, text, text, uuid) to authenticated;

create function public.record_director_lifecycle()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_table_name = 'profiles' then
    if new.role = 'TD' and (tg_op = 'INSERT' or old.role = 'USER') then
      insert into public.director_conversion_events(user_id, event_name, page, feature, event_key)
        values (new.id, 'director_provisioned', 'onboarding', 'general', 'once') on conflict do nothing;
    end if;
  elsif new.dismissed_at is not null and old.dismissed_at is null then
    insert into public.director_conversion_events(user_id, event_name, page, feature, event_key)
      values (new.user_id, 'welcome_modal_dismissed', 'dashboard', 'general', 'once') on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger record_director_provisioned after insert or update of role on public.profiles
  for each row execute function public.record_director_lifecycle();
create trigger record_director_welcome_dismissed after update of dismissed_at on public.director_welcome
  for each row execute function public.record_director_lifecycle();
revoke all on function public.record_director_lifecycle() from public, anon, authenticated;

create function public.record_checkout_started(p_user_id uuid, p_session_id text, p_page text, p_feature text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_session_id !~ '^cs_[A-Za-z0-9_]+$' or p_page not in ('dashboard', 'tournament', 'account', 'navigation')
    or p_feature not in ('general', 'instant_replay', 'broadcast', 'branding', 'sponsors', 'multi_camera', 'templates', 'formats', 'pricing')
    then raise exception 'Invalid checkout event'; end if;
  if not exists (select 1 from public.stripe_checkout_attempts where user_id = p_user_id and stripe_session_id = p_session_id)
    then raise exception 'Checkout session not associated'; end if;
  insert into public.director_conversion_events(user_id, event_name, page, feature, event_key)
    values (p_user_id, 'checkout_started', p_page, p_feature, p_session_id) on conflict do nothing;
end;
$$;
revoke all on function public.record_checkout_started(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.record_checkout_started(uuid, text, text, text) to service_role;

alter function public.stripe_apply_sync(uuid, text, bigint, boolean, jsonb, jsonb, text) rename to stripe_apply_sync_internal;
revoke all on function public.stripe_apply_sync_internal(uuid, text, bigint, boolean, jsonb, jsonb, text)
  from public, anon, authenticated, service_role;
create function public.stripe_apply_sync(
  p_user_id uuid, p_customer_id text, p_generation bigint, p_livemode boolean,
  p_subscriptions jsonb, p_event jsonb, p_source text
)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  result text;
  subscription jsonb;
begin
  result := public.stripe_apply_sync_internal(p_user_id, p_customer_id, p_generation, p_livemode, p_subscriptions, p_event, p_source);
  if result = 'applied' and p_source = 'webhook' then
    for subscription in select value from jsonb_array_elements(p_subscriptions) loop
      if (subscription->>'entitled')::boolean and subscription->>'status' = 'active' then
        insert into public.director_conversion_events(user_id, event_name, page, feature, event_key)
          values (p_user_id, 'subscription_activated', 'billing', lower(subscription->>'tier'), subscription->>'id')
          on conflict do nothing;
      end if;
    end loop;
  end if;
  return result;
end;
$$;
revoke all on function public.stripe_apply_sync(uuid, text, bigint, boolean, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.stripe_apply_sync(uuid, text, bigint, boolean, jsonb, jsonb, text) to service_role;

create function public.director_conversion_report(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  since_time timestamptz;
  result jsonb;
begin
  if not public.is_platform_admin_user() then raise exception 'Platform administrator required'; end if;
  if p_days is not null and p_days not in (7, 30, 90) then raise exception 'Invalid reporting period'; end if;
  since_time := case when p_days is null then '-infinity'::timestamptz else now() - make_interval(days => p_days) end;
  with events as (
    select * from public.director_conversion_events where occurred_at >= since_time
  ), checkout_users as (
    select distinct user_id from events where event_name = 'checkout_started'
  ), activated_users as (
    select distinct user_id from events where event_name = 'subscription_activated'
  ), feature_counts as (
    select feature, count(*)::integer as selections from events where event_name = 'premium_feature_clicked'
      group by feature order by count(*) desc, feature limit 10
  )
  select jsonb_build_object(
    'basic_directors', (select count(*) from public.profiles where role = 'TD' and status = 'ACTIVE' and tier = 'BASIC'),
    'pro_plus_directors', (select count(*) from public.profiles where role = 'TD' and status = 'ACTIVE' and tier = 'PRO_PLUS'),
    'venue_directors', (select count(*) from public.profiles where role in ('TD', 'VENUE_ADMIN') and status = 'ACTIVE' and tier = 'VENUE'),
    'engaged_users', (select count(distinct user_id) from events where event_name in ('upgrade_button_clicked', 'premium_feature_clicked')),
    'checkout_users', (select count(*) from checkout_users),
    'activated_users', (select count(*) from activated_users),
    'checkout_and_activated_users', (select count(*) from checkout_users c join activated_users a using (user_id)),
    'features', coalesce((select jsonb_agg(to_jsonb(f)) from feature_counts f), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.director_conversion_report(integer) from public, anon;
grant execute on function public.director_conversion_report(integer) to authenticated;

commit;
