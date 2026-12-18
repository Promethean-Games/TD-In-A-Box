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
  and p.proname in ('stripe_reserve_checkout', 'stripe_reserve_sync', 'stripe_apply_sync')
order by p.proname;
