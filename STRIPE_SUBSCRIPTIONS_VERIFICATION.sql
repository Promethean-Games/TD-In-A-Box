-- Read-only inspection; run only after an operator has reviewed and applied the
-- billing migration. This does not inspect secrets or change production data.
select c.relname, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('stripe_customers', 'stripe_subscriptions',
    'stripe_webhook_events', 'stripe_subscription_sync_history', 'stripe_checkout_attempts')
order by c.relname;

select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('stripe_customers', 'stripe_subscriptions',
    'stripe_webhook_events', 'stripe_subscription_sync_history', 'stripe_checkout_attempts')
order by tablename, policyname;

select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('stripe_customers', 'stripe_subscriptions',
    'stripe_webhook_events', 'stripe_subscription_sync_history', 'stripe_checkout_attempts')
  and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
order by table_name, grantee, privilege_type;

select has_sequence_privilege('authenticated', 'public.stripe_subscription_sync_history_id_seq', 'USAGE') as authenticated_can_use_history_sequence,
  has_sequence_privilege('service_role', 'public.stripe_subscription_sync_history_id_seq', 'USAGE') as service_role_can_use_history_sequence;

select p.proname, has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_can_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('stripe_reserve_checkout', 'stripe_replace_checkout', 'stripe_reserve_sync', 'stripe_apply_sync')
order by p.proname;

-- Structural checks only. Behavioral, RLS-as-user, and Stripe sandbox tests
-- must be run separately; these flags do not prove production payment safety.
with required_tables(name) as (
  values ('stripe_customers'), ('stripe_subscriptions'), ('stripe_webhook_events'),
    ('stripe_subscription_sync_history'), ('stripe_checkout_attempts')
), required_functions(signature) as (
  values ('public.stripe_reserve_checkout(uuid,public.subscription_tier)'),
    ('public.stripe_replace_checkout(uuid,uuid,text,public.subscription_tier)'),
    ('public.stripe_reserve_sync(text,boolean)'),
    ('public.stripe_apply_sync(uuid,text,bigint,boolean,jsonb,jsonb,text)')
)
select
  (select bool_and(c.oid is not null and c.relrowsecurity)
    from required_tables t left join pg_class c on c.oid = to_regclass('public.' || t.name))
    as all_billing_tables_rls_enabled,
  (select bool_and(coalesce(not has_table_privilege('anon', c.oid, 'SELECT'), false))
    from required_tables t left join pg_class c on c.oid = to_regclass('public.' || t.name))
    as anon_read_blocked,
  (select bool_and(coalesce(not has_table_privilege('authenticated', c.oid, 'INSERT')
      and not has_table_privilege('authenticated', c.oid, 'UPDATE')
      and not has_table_privilege('authenticated', c.oid, 'DELETE'), false))
    from required_tables t left join pg_class c on c.oid = to_regclass('public.' || t.name))
    as authenticated_writes_blocked,
  (select bool_and(coalesce(not has_function_privilege('authenticated', to_regprocedure(signature), 'EXECUTE')
      and has_function_privilege('service_role', to_regprocedure(signature), 'EXECUTE'), false))
    from required_functions)
    as billing_rpc_permissions_restricted,
  exists (select 1 from pg_policies where schemaname = 'public'
    and tablename = 'stripe_subscriptions'
    and policyname = 'users_and_trusted_admin_read_billing_subscriptions'
    and cmd = 'SELECT' and 'authenticated' = any(roles))
    as billing_read_policy_present;
