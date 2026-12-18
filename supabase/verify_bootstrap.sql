-- Read-only verification for supabase/bootstrap_tdiab_tdtv.sql.
-- Run after the bootstrap commits; this query does not modify database state.
WITH expected_tables(table_name) AS (
  VALUES
    ('profiles'), ('platform_admin_config'), ('venues'), ('channels'),
    ('tournaments'), ('tournament_players'), ('broadcast_configs'), ('sponsors'),
    ('tdtv_comment_rooms'), ('tdtv_comments'),
    ('tdtv_broadcasts'), ('tdtv_broadcast_directory')
), table_status AS (
  SELECT
    e.table_name,
    to_regclass('public.' || e.table_name) IS NOT NULL AS table_exists,
    coalesce(c.relrowsecurity, false) AS rls_enabled,
    (SELECT count(*) FROM pg_policies p
      WHERE p.schemaname = 'public' AND p.tablename = e.table_name) AS policy_count
  FROM expected_tables e
  LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || e.table_name)
), expected_functions(function_name, function_signature) AS (
  VALUES
    ('is_platform_admin_user', 'public.is_platform_admin_user()'),
    ('handle_new_user', 'public.handle_new_user()'),
    ('post_tdtv_comment', 'public.post_tdtv_comment(uuid,text,text,text)'),
    ('close_tdtv_comment_room', 'public.close_tdtv_comment_room(text)'),
    ('can_manage_tdtv_broadcasts', 'public.can_manage_tdtv_broadcasts()'),
    ('publish_tdtv_broadcast', 'public.publish_tdtv_broadcast(jsonb)'),
    ('update_tdtv_broadcast_status', 'public.update_tdtv_broadcast_status(text,text,timestamp with time zone)'),
    ('heartbeat_tdtv_broadcast', 'public.heartbeat_tdtv_broadcast(text)'),
    ('get_tdtv_broadcast_directory', 'public.get_tdtv_broadcast_directory()'),
    ('get_my_tdtv_broadcasts', 'public.get_my_tdtv_broadcasts()')
), function_status AS (
  SELECT
    function_name,
    to_regprocedure(function_signature) IS NOT NULL AS function_exists
  FROM expected_functions
)
SELECT
  (SELECT count(*) FROM auth.users
   WHERE lower(email) = 'info@promethean-games.com') AS matching_auth_accounts,
  (SELECT count(*) FROM auth.users
   WHERE lower(email) = 'info@promethean-games.com'
     AND email_confirmed_at IS NOT NULL) AS confirmed_auth_accounts,
  u.id AS admin_auth_user_id,
  u.email_confirmed_at,
  p.role AS profile_role,
  p.status AS profile_status,
  p.verified AS profile_verified,
  u.raw_app_meta_data ->> 'role' AS app_metadata_role,
  u.raw_app_meta_data ->> 'status' AS app_metadata_status,
  u.raw_app_meta_data ->> 'verified' AS app_metadata_verified,
  pac.is_active AS admin_config_active,
  (
    (SELECT count(*) FROM auth.users
     WHERE lower(email) = 'info@promethean-games.com') = 1
    AND u.email_confirmed_at IS NOT NULL
    AND p.id = u.id
    AND p.role = 'PLATFORM_ADMIN'
    AND p.status = 'ACTIVE'
    AND p.verified
    AND pac.is_active
    AND u.raw_app_meta_data ->> 'role' = 'PLATFORM_ADMIN'
    AND u.raw_app_meta_data ->> 'status' = 'ACTIVE'
    AND u.raw_app_meta_data ->> 'verified' = 'true'
  ) AS admin_provisioning_ok,
  (SELECT bool_and(table_exists AND rls_enabled) FROM table_status) AS all_expected_tables_have_rls_enabled,
  (SELECT bool_and(function_exists) FROM function_status) AS all_required_functions_exist,
  (SELECT jsonb_agg(jsonb_build_object(
      'table', table_name, 'exists', table_exists,
      'rls_enabled', rls_enabled, 'policy_count', policy_count
    ) ORDER BY table_name) FROM table_status) AS table_status
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
LEFT JOIN public.platform_admin_config pac
  ON lower(pac.admin_email) = lower(u.email)
WHERE lower(u.email) = 'info@promethean-games.com';
