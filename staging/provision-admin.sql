-- Runs only as a privileged database user. No client-callable promotion RPC exists.
begin;
do $$
declare
  target_id uuid := current_setting('tdiab.admin_user_id')::uuid;
  account auth.users%rowtype;
  config_count integer;
begin
  if coalesce(current_setting('tdiab.staging_ref', true), '') !~ '^[a-z0-9]{20}$'
     or coalesce(current_setting('tdiab.production_ref', true), '') !~ '^[a-z0-9]{20}$'
     or current_setting('tdiab.staging_ref', true) = current_setting('tdiab.production_ref', true) then
    raise exception 'Distinct staging and production project references are required';
  end if;
  if to_regclass('tdiab_staging_private.environment') is null then
    raise exception 'Missing staging environment marker';
  end if;
  if (select count(*) from tdiab_staging_private.environment) <> 1
     or not exists (select 1 from tdiab_staging_private.environment
       where environment = 'staging' and project_ref = current_setting('tdiab.staging_ref')) then
    raise exception 'Staging environment marker does not match target project';
  end if;
  select * into account from auth.users where id = target_id for update;
  if not found or account.email is null or account.email_confirmed_at is null
     or (account.banned_until is not null and account.banned_until > now()) then
    raise exception 'Target must be an existing, confirmed, unbanned Auth account';
  end if;
  if not exists (select 1 from public.profiles where id = target_id and status = 'ACTIVE') then
    raise exception 'Target must have an active profile';
  end if;
  select count(*) into config_count from public.platform_admin_config where lower(admin_email) = lower(account.email);
  if config_count > 1 then
    raise exception 'Ambiguous administrator configuration';
  elsif config_count = 0 then
    insert into public.platform_admin_config (admin_email, is_active, verified_by, verified_at)
    values (account.email, true, 'staging-db-provisioning', now());
  else
    update public.platform_admin_config set is_active = true, verified_by = 'staging-db-provisioning',
      verified_at = now(), updated_at = now() where lower(admin_email) = lower(account.email);
  end if;
  insert into public.platform_admin_assignments (user_id) values (target_id) on conflict do nothing;
  update public.profiles set email = account.email, role = 'PLATFORM_ADMIN', status = 'ACTIVE',
    verified = true, updated_at = now() where id = target_id;
  update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) ||
    jsonb_build_object('role', 'PLATFORM_ADMIN', 'status', 'ACTIVE', 'verified', true),
    updated_at = now() where id = target_id;
end;
$$;
commit;
