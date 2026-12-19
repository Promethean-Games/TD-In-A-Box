begin;

alter table public.stripe_customers add column verified_paid_tier public.subscription_tier;

create function public.initialize_stripe_customer_baseline()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  select tier into strict new.baseline_tier from public.profiles where id = new.user_id for update;
  return new;
end;
$$;
revoke all on function public.initialize_stripe_customer_baseline() from public, anon, authenticated;
create trigger initialize_stripe_customer_baseline before insert on public.stripe_customers
  for each row execute function public.initialize_stripe_customer_baseline();

alter function public.stripe_apply_sync(uuid, text, bigint, boolean, jsonb, jsonb, text)
  rename to stripe_apply_sync_with_analytics;
revoke all on function public.stripe_apply_sync_with_analytics(uuid, text, bigint, boolean, jsonb, jsonb, text)
  from public, anon, authenticated, service_role;

create function public.stripe_apply_sync(
  p_user_id uuid, p_customer_id text, p_generation bigint, p_livemode boolean,
  p_subscriptions jsonb, p_event jsonb, p_source text
)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  result text;
  paid_tier public.subscription_tier := 'BASIC';
  item jsonb;
begin
  result := public.stripe_apply_sync_with_analytics(p_user_id, p_customer_id, p_generation, p_livemode, p_subscriptions, p_event, p_source);
  if result = 'applied' then
    for item in select value from jsonb_array_elements(p_subscriptions) loop
      if (item->>'entitled')::boolean then paid_tier := (item->>'tier')::public.subscription_tier; end if;
    end loop;
    update public.stripe_customers set verified_paid_tier = paid_tier where user_id = p_user_id;
  end if;
  return result;
end;
$$;
revoke all on function public.stripe_apply_sync(uuid, text, bigint, boolean, jsonb, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.stripe_apply_sync(uuid, text, bigint, boolean, jsonb, jsonb, text) to service_role;

create function public.admin_director_tier_details(p_user_ids uuid[])
returns table(user_id uuid, complimentary_tier public.subscription_tier, paid_tier public.subscription_tier, billing_ready boolean)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_user_ids is null or cardinality(p_user_ids) > 25 then raise exception 'Invalid director list.'; end if;
  return query select p.id, coalesce(c.baseline_tier, p.tier),
    case when c.user_id is null then 'BASIC'::public.subscription_tier else c.verified_paid_tier end,
    c.user_id is null or c.verified_paid_tier is not null
    from public.profiles p left join public.stripe_customers c on c.user_id = p.id
    where p.id = any(p_user_ids) and p.role = 'TD';
end;
$$;
revoke all on function public.admin_director_tier_details(uuid[]) from public, anon;
grant execute on function public.admin_director_tier_details(uuid[]) to authenticated;

create function public.admin_set_director_complimentary_tier(
  p_user_id uuid, p_tier text, p_expected_tier text, p_expected_paid_tier text
)
returns public.subscription_tier language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  customer public.stripe_customers%rowtype;
  profile public.profiles%rowtype;
  has_customer boolean;
  previous_tier public.subscription_tier;
  paid_tier public.subscription_tier;
  effective_tier public.subscription_tier;
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_user_id is null or p_tier is null or p_tier not in ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE')
    or p_expected_tier is null or p_expected_paid_tier is null then raise exception 'Invalid tier selection.'; end if;
  select * into customer from public.stripe_customers where user_id = p_user_id for update;
  has_customer := found;
  select * into profile from public.profiles where id = p_user_id for update;
  if not found or profile.role <> 'TD' or p_user_id = auth.uid() then raise exception 'Director account not found.'; end if;
  if not has_customer and exists (select 1 from public.stripe_customers where user_id = p_user_id) then
    raise exception 'Billing changed. Refresh and try again.';
  end if;
  previous_tier := case when has_customer then customer.baseline_tier else profile.tier end;
  paid_tier := case when has_customer then customer.verified_paid_tier else 'BASIC'::public.subscription_tier end;
  if paid_tier is null then raise exception 'Billing must be synchronized before changing access.'; end if;
  if has_customer and profile.tier is distinct from coalesce(customer.last_applied_tier, customer.baseline_tier) then
    raise exception 'Director access must be synchronized before it can be changed.';
  end if;
  if previous_tier::text <> p_expected_tier or paid_tier::text <> p_expected_paid_tier then
    raise exception 'Director access changed. Refresh and review the current tiers.';
  end if;
  effective_tier := p_tier::public.subscription_tier;
  if paid_tier = 'VENUE' then effective_tier := 'VENUE';
  elsif paid_tier = 'PRO_PLUS' and effective_tier <> 'VENUE' then effective_tier := 'PRO_PLUS'; end if;
  if has_customer then
    update public.stripe_customers set baseline_tier = p_tier::public.subscription_tier,
      last_applied_tier = effective_tier, updated_at = now() where user_id = p_user_id;
  end if;
  update public.profiles set tier = effective_tier, updated_at = now() where id = p_user_id;
  update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) ||
    jsonb_build_object('tier', effective_tier::text), updated_at = now() where id = p_user_id;
  perform public.append_platform_admin_audit_event(
    'access', 'director_complimentary_tier_changed', 'director', p_user_id::text, 'success', null,
    jsonb_build_object('complimentary_tier', previous_tier, 'effective_tier', profile.tier, 'paid_tier', paid_tier),
    jsonb_build_object('complimentary_tier', p_tier, 'effective_tier', effective_tier, 'paid_tier', paid_tier)
  );
  return effective_tier;
end;
$$;
revoke all on function public.admin_set_director_complimentary_tier(uuid, text, text, text) from public, anon;
grant execute on function public.admin_set_director_complimentary_tier(uuid, text, text, text) to authenticated;
commit;
