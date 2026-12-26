\set ON_ERROR_STOP on

select version, name from supabase_migrations.schema_migrations order by version;

select c.oid::regclass as relation, pg_get_userbyid(c.relowner) as owner,
  c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.relacl,
  has_table_privilege('anon', c.oid, 'select') as anon_select,
  has_table_privilege('authenticated', c.oid, 'select') as authenticated_select,
  has_table_privilege('authenticated', c.oid, 'update') as authenticated_update
from pg_class c where c.oid = to_regclass('public.tdtv_lobby_config');

select a.attnum, a.attname, format_type(a.atttypid, a.atttypmod) as type,
  a.attnotnull, pg_get_expr(d.adbin, d.adrelid) as default_value, a.attacl
from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
where a.attrelid = to_regclass('public.tdtv_lobby_config') and a.attnum > 0 and not a.attisdropped
order by a.attnum;

select conname, pg_get_constraintdef(oid) as definition, convalidated
from pg_constraint where conrelid = to_regclass('public.tdtv_lobby_config') order by conname;

select policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname = 'public' and tablename = 'tdtv_lobby_config'
order by policyname;

select p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
  pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.proconfig, p.proacl,
  has_function_privilege('anon', p.oid, 'execute') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
  md5(pg_get_functiondef(p.oid)) as definition_fingerprint
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in
  ('admin_save_tdtv_lobby', 'is_platform_admin_user', 'end_completed_tournament_broadcast',
   'reject_completed_tournament_broadcast', 'is_tdtv_channel_tournament_completed')
order by p.proname, arguments;

select n.nspname, c.relname, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) as definition
from pg_trigger t join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and not t.tgisinternal
  and (c.relname = 'tdtv_lobby_config'
    or t.tgname in ('end_completed_tournament_broadcast', 'reject_completed_tournament_broadcast'))
order by c.relname, t.tgname;

select to_regclass('public.tdtv_lobby_config') is not null as lobby_exists \gset
\if :lobby_exists
select id, jsonb_typeof(slides) as slides_type, jsonb_array_length(slides) as slide_count,
  updated_at, updated_by from public.tdtv_lobby_config;
\endif
