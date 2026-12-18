do $$
declare
  admin_user_id uuid;
  matching_accounts integer;
  confirmed_accounts integer;
begin
  select
    count(*),
    count(*) filter (where email_confirmed_at is not null)
  into matching_accounts, confirmed_accounts
  from auth.users
  where lower(email) = 'info@promethean-games.com';

  if matching_accounts <> 1 or confirmed_accounts <> 1 then
    raise exception 'Expected exactly one Auth account for info@promethean-games.com with a confirmed email; found % matching account(s), % confirmed.',
      matching_accounts, confirmed_accounts;
  end if;

  select id
  into admin_user_id
  from auth.users
  where lower(email) = 'info@promethean-games.com'
    and email_confirmed_at is not null
  for update;

  if admin_user_id is null then
    raise exception 'Cannot provision platform admin: the info@promethean-games.com Auth account must have a confirmed email.';
  end if;

  insert into public.platform_admin_config (admin_email, is_active, verified_by, verified_at)
  values ('info@promethean-games.com', true, '20261217030000_provision_platform_admin', now())
  on conflict (admin_email) do update
  set is_active = true,
      verified_by = excluded.verified_by,
      verified_at = excluded.verified_at,
      updated_at = now();

  update auth.users
  set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
        'role', 'PLATFORM_ADMIN',
        'status', 'ACTIVE',
        'verified', true
      ),
      updated_at = now()
  where id = admin_user_id;

  insert into public.profiles (id, name, email, role, tier, status, verified)
  select
    id,
    coalesce(nullif(btrim(raw_user_meta_data ->> 'name'), ''), split_part(email, '@', 1)),
    email,
    'PLATFORM_ADMIN',
    'BASIC',
    'ACTIVE',
    true
  from auth.users
  where id = admin_user_id
  on conflict (id) do update
  set email = excluded.email,
      role = excluded.role,
      status = excluded.status,
      verified = excluded.verified,
      updated_at = now();
end;
$$;
