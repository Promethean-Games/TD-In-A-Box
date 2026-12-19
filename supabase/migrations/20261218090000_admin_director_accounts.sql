begin;

create table public.director_deactivations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  previous_banned_until timestamptz,
  deactivated_at timestamptz not null default now()
);
alter table public.director_deactivations enable row level security;
revoke all on public.director_deactivations from public, anon, authenticated;

create function public.admin_update_director(p_user_id uuid, p_name text, p_username text, p_status text)
returns void language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  old_profile public.profiles%rowtype;
  old_ban timestamptz;
  saved_ban timestamptz;
  clean_username text := nullif(lower(btrim(p_username)), '');
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_user_id is null or p_name is null or length(btrim(p_name)) not between 1 and 100
    or p_status is null or p_status not in ('ACTIVE', 'INACTIVE')
    or (clean_username is not null and clean_username !~ '^[a-z0-9][a-z0-9._-]{2,29}$') then
    raise exception 'Invalid director details.';
  end if;
  select * into old_profile from public.profiles where id = p_user_id for update;
  if not found or old_profile.role <> 'TD' or p_user_id = auth.uid() then
    raise exception 'Director account not found.';
  end if;
  if old_profile.status = 'SUSPENDED' then
    raise exception 'Suspended accounts require a separate administrator review.';
  end if;
  select banned_until into old_ban from auth.users where id = p_user_id for update;
  if not found then raise exception 'Director sign-in account not found.'; end if;

  if p_status = 'INACTIVE' and old_profile.status = 'ACTIVE' then
    insert into public.director_deactivations(user_id, previous_banned_until)
      values (p_user_id, old_ban);
    update auth.users set banned_until = '9999-12-31 00:00:00+00'::timestamptz where id = p_user_id;
  elsif p_status = 'ACTIVE' and old_profile.status = 'INACTIVE' then
    if old_ban is distinct from '9999-12-31 00:00:00+00'::timestamptz then
      raise exception 'The account ban has changed and requires administrator review.';
    end if;
    delete from public.director_deactivations where user_id = p_user_id returning previous_banned_until into saved_ban;
    if not found then
      raise exception 'This inactive account was not deactivated here and requires administrator review.';
    end if;
    update auth.users set banned_until = saved_ban where id = p_user_id;
  end if;

  begin
    update public.profiles set name = btrim(p_name), username = clean_username,
      status = p_status::public.account_status, updated_at = now() where id = p_user_id;
  exception when unique_violation then
    raise exception 'That TD username is already in use.';
  end;
  update auth.users set
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('name', btrim(p_name), 'username', clean_username),
    raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('status', p_status),
    updated_at = now()
    where id = p_user_id;
  perform public.append_platform_admin_audit_event(
    'access', 'director_account_updated', 'director', p_user_id::text, 'success', null,
    jsonb_build_object('name', old_profile.name, 'username', old_profile.username, 'status', old_profile.status),
    jsonb_build_object('name', btrim(p_name), 'username', clean_username, 'status', p_status)
  );
end;
$$;
revoke all on function public.admin_update_director(uuid, text, text, text) from public, anon;
grant execute on function public.admin_update_director(uuid, text, text, text) to authenticated;

create function public.admin_record_director_invitation(p_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if not exists (select 1 from public.profiles where id = p_user_id and role = 'TD') then
    raise exception 'Director account not found.';
  end if;
  perform public.append_platform_admin_audit_event(
    'access', 'director_invited', 'director', p_user_id::text, 'success', null, '{}'::jsonb, '{}'::jsonb
  );
end;
$$;
revoke all on function public.admin_record_director_invitation(uuid) from public, anon;
grant execute on function public.admin_record_director_invitation(uuid) to authenticated;

commit;
