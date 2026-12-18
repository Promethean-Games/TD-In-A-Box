-- Read-only inspection; run under an appropriately privileged operator role.
select to_regclass('public.tdtv_channel_moderation') as channel_restrictions,
       to_regclass('public.tdtv_director_moderation') as director_restrictions,
       to_regclass('public.tdtv_moderation_audit') as audit;
select c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in
  ('tdtv_channel_moderation', 'tdtv_director_moderation', 'tdtv_moderation_audit');
select tgname, tgenabled from pg_trigger
where tgrelid = 'public.tdtv_broadcasts'::regclass
  and tgname = 'guard_tdtv_moderation' and not tgisinternal;
select p.proname, p.prosecdef,
  has_function_privilege('anon', p.oid, 'execute') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in
  ('guard_tdtv_moderation', 'authorize_tdtv_live_relay', 'admin_list_tdtv_moderation', 'admin_moderate_tdtv_broadcast');
select tablename, policyname, roles, cmd, qual from pg_policies
where schemaname = 'public' and tablename in
  ('tdtv_channel_moderation', 'tdtv_director_moderation', 'tdtv_moderation_audit');
select has_table_privilege('anon', 'public.tdtv_moderation_audit', 'select') as anon_audit_select,
       has_table_privilege('authenticated', 'public.tdtv_moderation_audit', 'select') as authenticated_audit_select,
       has_table_privilege('authenticated', 'public.tdtv_moderation_audit', 'insert') as authenticated_audit_insert;
