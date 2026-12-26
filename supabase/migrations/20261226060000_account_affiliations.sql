begin;

-- Directory affiliation is deliberately separate from authorization in profiles and JWTs.
create table public.director_affiliations (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.director_affiliations enable row level security;
revoke all on public.director_affiliations from public, anon, authenticated;

-- A separate trusted grant, never directory membership, authorizes director work.
create table public.director_access_grants (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.director_access_grants enable row level security;
revoke all on public.director_access_grants from public, anon, authenticated;
grant select on public.director_access_grants to service_role;

-- Existing USER onboarding must use explicit registration, not mutate its access role.
do $$
declare definition text; old_branch text := $old$update public.profiles set role = 'TD', updated_at = now() where id = account.id;$old$;
begin
  select pg_get_functiondef('public.provision_director(boolean)'::regprocedure) into definition;
  if strpos(definition, old_branch) = 0 then raise exception 'Unexpected director provisioning definition; review required.'; end if;
  execute replace(definition, old_branch, $new$raise exception 'Use explicit director registration for an existing account.';$new$);
end $$;

create or replace function public.register_existing_director(p_username text)
returns void language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  clean_username text := lower(btrim(p_username));
  profile public.profiles%rowtype;
  account auth.users%rowtype;
begin
  if clean_username is null or clean_username !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then
    raise exception 'Enter a valid director username.';
  end if;
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'An active account is required.';
  end if;
  select * into account from auth.users where id = auth.uid() for update;
  if not found or account.banned_until > now() or coalesce(account.raw_app_meta_data->>'status', 'ACTIVE') <> 'ACTIVE' then
    raise exception 'An active account is required.';
  end if;
  select * into profile from public.profiles where id = auth.uid() for update;
  if not found or profile.status <> 'ACTIVE' then raise exception 'An active account is required.'; end if;
  if profile.role = 'USER' and coalesce(account.raw_app_meta_data->>'role', 'USER') <> 'USER' then
    raise exception 'Account identity requires review.';
  end if;
  if profile.username is not null and lower(profile.username) <> clean_username then
    raise exception 'This account already has a username; use that username.';
  end if;
  if profile.username is null then
    update public.profiles set username = clean_username, updated_at = now() where id = profile.id;
  end if;
  update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) ||
    jsonb_build_object('username', clean_username), updated_at = now() where id = profile.id;
  insert into public.director_affiliations(user_id) values (profile.id) on conflict do nothing;
  if profile.role = 'USER' then
    insert into public.director_access_grants(user_id) values (profile.id) on conflict do nothing;
    insert into public.director_welcome(user_id) values (profile.id) on conflict do nothing;
    insert into public.director_conversion_events(user_id, event_name, page, feature, event_key)
      values (profile.id, 'director_provisioned', 'onboarding', 'general', 'once') on conflict do nothing;
    update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) ||
      jsonb_build_object('director_access', true, 'tier', profile.tier, 'status', profile.status),
      updated_at = now() where id = profile.id;
  end if;
end $$;
revoke all on function public.register_existing_director(text) from public, anon, authenticated;
grant execute on function public.register_existing_director(text) to authenticated;

create or replace function public.director_server_entitled(p_user_id uuid, p_feature text)
returns boolean language sql stable security definer set search_path = public, auth, pg_temp as $$
  select exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = p_user_id and (p_user_id = auth.uid() or public.is_platform_admin_user()) and p.status = 'ACTIVE'
      and (u.banned_until is null or u.banned_until <= now())
      and (public.is_platform_admin_user() or
        ((p.role in ('TD', 'VENUE_ADMIN') or
          (p.role = 'USER' and exists (select 1 from public.director_access_grants g where g.user_id = p.id)))
          and case p_feature
            when 'tournament.basic' then true
            when 'tournament.advanced' then p.tier in ('PRO', 'PRO_PLUS', 'VENUE')
            when 'broadcast.local' then p.tier in ('PRO', 'PRO_PLUS', 'VENUE')
            when 'broadcast.tdtv' then p.tier in ('PRO_PLUS', 'VENUE')
            else false end))
  );
$$;
revoke all on function public.director_server_entitled(uuid, text) from public, anon, authenticated;
grant execute on function public.director_server_entitled(uuid, text) to authenticated;

do $$
declare definition text;
  old_text text := 'p.role in (''TD'', ''VENUE_ADMIN'', ''PLATFORM_ADMIN'')';
  new_text text := '(p.role in (''TD'', ''VENUE_ADMIN'', ''PLATFORM_ADMIN'') or
    (p.role = ''USER'' and exists (select 1 from public.director_access_grants g where g.user_id = p.id)))';
begin
  select pg_get_functiondef('public.post_tdtv_comment(uuid,text,text,text)'::regprocedure) into definition;
  if strpos(definition, old_text) = 0 then raise exception 'Unexpected comment authorization definition; review required.'; end if;
  execute replace(definition, old_text, new_text);
end $$;

-- A registered director can allocate a TD channel only after the resolver's
-- existing active-account and paid-entitlement checks have succeeded.
do $$
declare definition text;
  old_text text := 'if profile_role is distinct from ''TD'' then';
  new_text text := $replacement$if profile_role is distinct from 'TD' and not exists (
    select 1 from public.profiles p where p.id = auth.uid() and (
      (p.role = 'USER' and exists (select 1 from public.director_access_grants g where g.user_id = p.id))
      or (p.role = 'VENUE_ADMIN' and exists (select 1 from public.director_affiliations d where d.user_id = p.id))
    )
  ) then$replacement$;
begin
  select pg_get_functiondef('public.resolve_tdtv_channel(text,text,text)'::regprocedure) into definition;
  if strpos(definition, old_text) = 0 then raise exception 'Unexpected channel resolver definition; review required.'; end if;
  execute replace(definition, old_text, new_text);
end $$;

-- Keep existing TD administration available to independently authorized USER accounts.
do $$
declare definition text; old_text text; new_text text; target regprocedure;
begin
  for target, old_text, new_text in
    select * from (values
      ('public.admin_director_tier_details(uuid[])'::regprocedure,
        'and p.role = ''TD''',
        'and (p.role = ''TD'' or (p.role = ''USER'' and exists (select 1 from public.director_access_grants g where g.user_id = p.id)))'),
      ('public.admin_update_director(uuid,text,text,text)'::regprocedure,
        'old_profile.role <> ''TD''',
        '(old_profile.role <> ''TD'' and not (old_profile.role = ''USER'' and exists (select 1 from public.director_access_grants g where g.user_id = old_profile.id)))'),
      ('public.admin_set_director_complimentary_tier(uuid,text,text,text)'::regprocedure,
        'profile.role <> ''TD''',
        '(profile.role <> ''TD'' and not (profile.role = ''USER'' and exists (select 1 from public.director_access_grants g where g.user_id = profile.id)))'),
      ('public.record_director_conversion(text,text,text,uuid)'::regprocedure,
        'role in (''TD'', ''VENUE_ADMIN'')',
        '(role in (''TD'', ''VENUE_ADMIN'') or (role = ''USER'' and exists (select 1 from public.director_access_grants g where g.user_id = auth.uid())))'),
      ('public.director_conversion_report(integer)'::regprocedure,
        'where role = ''TD'' and status',
        'where (role = ''TD'' or (role = ''USER'' and exists (select 1 from public.director_access_grants g where g.user_id = profiles.id))) and status'),
      ('public.director_conversion_report(integer)'::regprocedure,
        'where role in (''TD'', ''VENUE_ADMIN'') and status',
        'where (role in (''TD'', ''VENUE_ADMIN'') or (role = ''USER'' and exists (select 1 from public.director_access_grants g where g.user_id = profiles.id))) and status')
    ) as replacements(target, old_text, new_text)
  loop
    select pg_get_functiondef(target) into definition;
    if strpos(definition, old_text) = 0 then raise exception 'Unexpected definition for %; review required.', target; end if;
    execute replace(definition, old_text, new_text);
  end loop;
end $$;

-- Public event eligibility follows the same explicit grant, never affiliation rows.
do $$
declare definition text; target regprocedure; target_name text;
  old_text text := 'p.role in (''TD'', ''VENUE_ADMIN'')';
  new_text text := '(p.role in (''TD'', ''VENUE_ADMIN'') or (p.role = ''USER'' and exists (select 1 from public.director_access_grants g where g.user_id = p.id)))';
begin
  for target_name in select unnest(array[
    'public.get_tdtv_event_schedule()',
    'public.get_public_tdtv_event(text)'
  ]) loop
    target := to_regprocedure(target_name);
    if target is null and target_name = 'public.get_public_tdtv_event(text)' then
      continue;
    elsif target is null then
      raise exception 'Expected public event function is missing: %', target_name;
    end if;
    select pg_get_functiondef(target) into definition;
    if strpos(definition, old_text) = 0 then raise exception 'Unexpected definition for %; review required.', target; end if;
    execute replace(definition, old_text, new_text);
  end loop;
end $$;

drop function public.admin_account_roles(uuid[]);
create function public.admin_account_roles(p_user_ids uuid[])
returns table (user_id uuid, is_director boolean, is_visitor boolean, is_venue_manager boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_user_ids is null or cardinality(p_user_ids) > 100 then raise exception 'Invalid account selection.'; end if;
  return query select p.id, (p.role = 'TD' or d.user_id is not null), v.user_id is not null, p.role = 'VENUE_ADMIN'
    from public.profiles p left join public.viewer_profiles v on v.user_id = p.id
    left join public.director_affiliations d on d.user_id = p.id where p.id = any(p_user_ids);
end $$;
revoke all on function public.admin_account_roles(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_account_roles(uuid[]) to authenticated;

create or replace function public.admin_list_visitors(
  p_search text default '', p_role text default '', p_page integer default 0,
  p_desc boolean default false, p_user_id uuid default null
) returns jsonb language plpgsql stable security definer set search_path = public, auth, pg_temp as $$
declare result jsonb;
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_page is null or p_page < 0 or p_page > 100000 or p_role is null or p_role not in ('', 'TD', 'VISITOR', 'VENUE_MANAGER')
    or length(coalesce(p_search, '')) > 200 then raise exception 'Invalid visitor filter.'; end if;
  with matching as (
    select v.user_id, v.first_name, v.last_name, v.created_at, p.email, p.status,
      (p.role = 'TD' or d.user_id is not null) as is_director, p.role = 'VENUE_ADMIN' as is_venue_manager,
      nullif(to_jsonb(u)->>'last_sign_in_at', '') as last_sign_in,
      (select count(*) from public.tdtv_comments c where c.author_id = v.user_id) as comment_count
    from public.viewer_profiles v join public.profiles p on p.id = v.user_id
      join auth.users u on u.id = v.user_id left join public.director_affiliations d on d.user_id = p.id
    where (p_user_id is null or v.user_id = p_user_id)
      and (p_role in ('', 'VISITOR') or (p_role = 'TD' and (p.role = 'TD' or d.user_id is not null))
        or (p_role = 'VENUE_MANAGER' and p.role = 'VENUE_ADMIN'))
      and (coalesce(btrim(p_search), '') = '' or
        position(lower(btrim(p_search)) in lower(v.first_name || ' ' || v.last_name)) > 0 or
        position(lower(btrim(p_search)) in lower(p.email)) > 0)
  ), page_rows as (
    select * from matching order by case when not coalesce(p_desc, false) then lower(first_name || ' ' || last_name) end asc,
      case when coalesce(p_desc, false) then lower(first_name || ' ' || last_name) end desc, user_id
    limit 25 offset (p_page * 25)
  )
  select jsonb_build_object('total', (select count(*) from matching),
    'rows', coalesce((select jsonb_agg(to_jsonb(page_rows)) from page_rows), '[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.admin_list_visitors(text, text, integer, boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_list_visitors(text, text, integer, boolean, uuid) to authenticated;

create function public.admin_list_director_affiliations(p_page integer default 0, p_search text default '', p_user_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare result jsonb;
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_page is null or p_page < 0 or p_page > 100000 or length(coalesce(p_search, '')) > 200 then
    raise exception 'Invalid director filter.';
  end if;
  with matching as (
    select p.id, p.name, p.email, p.username, p.status, p.tier,
      (p.role = 'TD' or (p.role = 'USER' and g.user_id is not null)) as managed_director,
      (p.role = 'VENUE_ADMIN') as is_venue_manager, (v.user_id is not null) as is_visitor
    from public.profiles p left join public.director_affiliations d on d.user_id = p.id
      left join public.director_access_grants g on g.user_id = p.id
      left join public.viewer_profiles v on v.user_id = p.id
    where (p.role = 'TD' or d.user_id is not null) and (p_user_id is null or p.id = p_user_id)
      and (coalesce(btrim(p_search), '') = '' or position(lower(btrim(p_search)) in lower(p.name)) > 0)
  ), page_rows as (select * from matching order by name, id limit 25 offset (p_page * 25))
  select jsonb_build_object('total', (select count(*) from matching),
    'rows', coalesce((select jsonb_agg(to_jsonb(page_rows)) from page_rows), '[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.admin_list_director_affiliations(integer, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_list_director_affiliations(integer, text, uuid) to authenticated;

create function public.admin_list_venues(p_page integer default 0, p_search text default '')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare result jsonb;
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_page is null or p_page < 0 or p_page > 100000 or length(coalesce(p_search, '')) > 200 then
    raise exception 'Invalid venue filter.';
  end if;
  with venue_rows as (
    select v.id, coalesce(nullif(to_jsonb(v)->>'name', ''), v.id::text) as name,
      to_jsonb(v)->>'status' as status, to_jsonb(v)->>'region' as region
    from public.venues v
  ), matching as (
    select * from venue_rows where coalesce(btrim(p_search), '') = ''
      or position(lower(btrim(p_search)) in lower(name)) > 0
  ), page_rows as (
    select * from matching order by lower(name), id limit 25 offset (p_page * 25)
  )
  select jsonb_build_object('total', (select count(*) from matching),
    'rows', coalesce((select jsonb_agg(to_jsonb(page_rows)) from page_rows), '[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.admin_list_venues(integer, text) from public, anon, authenticated;
grant execute on function public.admin_list_venues(integer, text) to authenticated;

create function public.admin_list_venue_managers(p_page integer default 0, p_search text default '', p_user_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare result jsonb;
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_page is null or p_page < 0 or p_page > 100000 or length(coalesce(p_search, '')) > 200 then
    raise exception 'Invalid venue manager filter.';
  end if;
  with matching as (
    select p.id, p.name, p.email, p.status, (v.user_id is not null) as is_visitor,
      (d.user_id is not null) as is_director,
      coalesce((select jsonb_agg(jsonb_build_object('id', venue.id,
        'name', coalesce(nullif(to_jsonb(venue)->>'name', ''), venue.id::text)) order by venue.id)
        from public.venues venue where venue.id::text = any(p.venue_ids)), '[]'::jsonb) as venues
    from public.profiles p
      left join public.viewer_profiles v on v.user_id = p.id
      left join public.director_affiliations d on d.user_id = p.id
    where p.role = 'VENUE_ADMIN' and (p_user_id is null or p.id = p_user_id)
      and (coalesce(btrim(p_search), '') = '' or
        position(lower(btrim(p_search)) in lower(p.name)) > 0 or
        position(lower(btrim(p_search)) in lower(p.email)) > 0)
  ), page_rows as (
    select * from matching order by lower(name), id limit 25 offset (p_page * 25)
  )
  select jsonb_build_object('total', (select count(*) from matching),
    'rows', coalesce((select jsonb_agg(to_jsonb(page_rows)) from page_rows), '[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.admin_list_venue_managers(integer, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_list_venue_managers(integer, text, uuid) to authenticated;

commit;
