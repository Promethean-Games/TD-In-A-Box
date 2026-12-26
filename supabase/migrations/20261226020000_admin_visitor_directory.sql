begin;

-- A viewer profile and director registration may belong to the same Auth user.
drop trigger if exists prevent_viewer_role_change on public.profiles;
drop function if exists public.prevent_viewer_role_change();

create or replace function public.prevent_self_service_profile_privilege_changes()
returns trigger language plpgsql security invoker set search_path = public, auth, pg_temp as $$
begin
  if current_user = 'authenticated' and auth.uid() is not null and auth.uid() = new.id then
    if tg_op = 'INSERT' then
      if new.role <> 'USER' or new.tier <> 'BASIC' or new.status <> 'ACTIVE'
        or new.verified or cardinality(new.venue_ids) <> 0 or cardinality(new.permissions) <> 0
        or new.td_profile_id is not null or new.td_channel_id is not null then
        raise exception 'Account access fields can only be assigned by trusted provisioning.';
      end if;
    elsif new.role is distinct from old.role or new.tier is distinct from old.tier
      or new.status is distinct from old.status or new.verified is distinct from old.verified
      or new.venue_ids is distinct from old.venue_ids or new.permissions is distinct from old.permissions
      or new.td_profile_id is distinct from old.td_profile_id
      or new.td_channel_id is distinct from old.td_channel_id then
      raise exception 'Account access fields can only be changed by an administrator.';
    end if;
  end if;
  return new;
end;
$$;

-- Channel 00 is a system lobby, never a destination for a tournament broadcast.
create function public.guard_lobby_broadcast_assignment()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and lower(btrim(old.channel_id)) = 'channel-00-loop'
    and (new.channel_id is distinct from old.channel_id or new.channel_number is distinct from old.channel_number) then
    raise exception 'The lobby system channel cannot be reassigned or renumbered.';
  end if;
  if tg_op = 'INSERT' or new.channel_id is distinct from old.channel_id
    or new.channel_number is distinct from old.channel_number then
    if lower(btrim(new.channel_id)) in ('channel-00-loop', 'channel-tdtv')
      or btrim(new.channel_number) ~ '^0+$' then
      raise exception 'Channel 00 is reserved for the system lobby.';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard_lobby_broadcast_assignment before insert or update of channel_id, channel_number
  on public.tdtv_broadcasts for each row execute function public.guard_lobby_broadcast_assignment();
revoke all on function public.guard_lobby_broadcast_assignment() from public, anon, authenticated;

create function public.join_viewer_comments(p_first_name text, p_last_name text)
returns void language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  first_name text := btrim(p_first_name);
  last_name text := btrim(p_last_name);
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
    or not exists (select 1 from public.profiles where id = auth.uid() and status = 'ACTIVE') then
    raise exception 'An active account is required.';
  end if;
  if first_name is null or length(first_name) not between 1 and 32
    or last_name is null or length(last_name) not between 1 and 100 then
    raise exception 'Enter a valid first and last name.';
  end if;
  insert into public.viewer_profiles(user_id, first_name, last_name)
    values (auth.uid(), first_name, last_name) on conflict (user_id) do nothing;
end;
$$;
revoke all on function public.join_viewer_comments(text, text) from public, anon, authenticated;
grant execute on function public.join_viewer_comments(text, text) to authenticated;

-- The director onboarding UI calls this only after the user explicitly registers.
create function public.register_existing_director(p_username text)
returns void language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  clean_username text := lower(btrim(p_username));
begin
  if clean_username is null or clean_username !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then
    raise exception 'Enter a valid director username.';
  end if;
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' or not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'USER' and status = 'ACTIVE'
  ) then raise exception 'An active non-director account is required.'; end if;
  perform public.provision_director(true);
  update public.profiles set username = clean_username, updated_at = now() where id = auth.uid() and role = 'TD';
  if not found then raise exception 'Director registration did not complete.'; end if;
end;
$$;
revoke all on function public.register_existing_director(text) from public, anon, authenticated;
grant execute on function public.register_existing_director(text) to authenticated;

create function public.admin_account_roles(p_user_ids uuid[])
returns table (user_id uuid, is_director boolean, is_visitor boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_user_ids is null or cardinality(p_user_ids) > 100 then raise exception 'Invalid account selection.'; end if;
  return query select p.id, p.role = 'TD', v.user_id is not null
    from public.profiles p left join public.viewer_profiles v on v.user_id = p.id
    where p.id = any(p_user_ids);
end;
$$;
revoke all on function public.admin_account_roles(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_account_roles(uuid[]) to authenticated;

create function public.admin_list_visitors(
  p_search text default '', p_role text default '', p_page integer default 0,
  p_desc boolean default false, p_user_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = public, auth, pg_temp as $$
declare
  result jsonb;
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_page is null or p_page < 0 or p_page > 100000 or p_role not in ('', 'TD', 'VISITOR', 'VENUE_MANAGER')
    or length(coalesce(p_search, '')) > 200 then raise exception 'Invalid visitor filter.'; end if;
  with matching as (
    select v.user_id, v.first_name, v.last_name, v.created_at, p.email, p.status,
      p.role = 'TD' as is_director,
      nullif(to_jsonb(u)->>'last_sign_in_at', '') as last_sign_in,
      (select count(*) from public.tdtv_comments c where c.author_id = v.user_id) as comment_count
    from public.viewer_profiles v join public.profiles p on p.id = v.user_id
      join auth.users u on u.id = v.user_id
    where (p_user_id is null or v.user_id = p_user_id)
      and (p_role in ('', 'VISITOR') or (p_role = 'TD' and p.role = 'TD'))
      and (coalesce(btrim(p_search), '') = '' or
        position(lower(btrim(p_search)) in lower(v.first_name || ' ' || v.last_name)) > 0 or
        position(lower(btrim(p_search)) in lower(p.email)) > 0)
  ), page_rows as (
    select * from matching
    order by case when not coalesce(p_desc, false) then lower(first_name || ' ' || last_name) end asc,
      case when coalesce(p_desc, false) then lower(first_name || ' ' || last_name) end desc, user_id
    limit 25 offset (p_page * 25)
  )
  select jsonb_build_object('total', (select count(*) from matching),
    'rows', coalesce((select jsonb_agg(to_jsonb(page_rows)) from page_rows), '[]'::jsonb)) into result;
  return result;
end;
$$;
revoke all on function public.admin_list_visitors(text, text, integer, boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_list_visitors(text, text, integer, boolean, uuid) to authenticated;

commit;
