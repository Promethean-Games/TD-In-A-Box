-- Run only through staging-admin.mjs against a new, independently verified staging project.
begin;
do $$
begin
  if coalesce(current_setting('tdiab.staging_ref', true), '') !~ '^[a-z0-9]{20}$'
     or coalesce(current_setting('tdiab.production_ref', true), '') !~ '^[a-z0-9]{20}$'
     or current_setting('tdiab.staging_ref', true) = current_setting('tdiab.production_ref', true) then
    raise exception 'Distinct staging and production project references are required';
  end if;
  if to_regclass('public.platform_admin_assignments') is null then
    raise exception 'Apply the environment administrator migration first';
  end if;
  if exists (select 1 from public.platform_admin_assignments) then
    raise exception 'Staging marker may only be initialized before any administrator assignments';
  end if;
  if exists (select 1 from public.platform_admin_config) then
    raise exception 'Staging marker requires an empty administrator configuration';
  end if;
end;
$$;
create schema tdiab_staging_private;
revoke all on schema tdiab_staging_private from public, anon, authenticated, service_role;
create table tdiab_staging_private.environment (
  project_ref text primary key,
  environment text not null check (environment = 'staging')
);
revoke all on tdiab_staging_private.environment from public, anon, authenticated, service_role;
insert into tdiab_staging_private.environment values (current_setting('tdiab.staging_ref'), 'staging');
commit;
