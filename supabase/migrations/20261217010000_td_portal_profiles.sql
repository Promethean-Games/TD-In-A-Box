alter table public.profiles
  add column if not exists username text;

update public.profiles
set username = lower(btrim(username))
where username is not null;

alter table public.profiles
  drop constraint if exists profiles_username_format_check;
alter table public.profiles
  add constraint profiles_username_format_check
  check (username is null or username ~ '^[a-z0-9][a-z0-9._-]{2,29}$');

create unique index if not exists profiles_username_lower_unique_idx
  on public.profiles (lower(username))
  where username is not null;

create or replace function public.normalize_td_profile_username()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.username is not null then
    new.username := lower(btrim(new.username));
  end if;
  return new;
end;
$$;

drop trigger if exists normalize_td_profile_username on public.profiles;
create trigger normalize_td_profile_username
  before insert or update of username on public.profiles
  for each row execute function public.normalize_td_profile_username();

create or replace function public.prevent_self_service_profile_privilege_changes()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if auth.uid() is not null and auth.uid() = new.id then
    if tg_op = 'INSERT' then
      if new.role not in ('USER', 'TD')
        or new.tier <> 'BASIC'
        or new.status <> 'ACTIVE'
        or new.verified
        or cardinality(new.venue_ids) <> 0
        or cardinality(new.permissions) <> 0
        or new.td_profile_id is not null
        or new.td_channel_id is not null then
        raise exception 'Account access fields can only be assigned by trusted provisioning.';
      end if;
    elsif new.role is distinct from old.role
      or new.tier is distinct from old.tier
      or new.status is distinct from old.status
      or new.verified is distinct from old.verified
      or new.venue_ids is distinct from old.venue_ids
      or new.permissions is distinct from old.permissions
      or new.td_profile_id is distinct from old.td_profile_id
      or new.td_channel_id is distinct from old.td_channel_id then
      raise exception 'Account access fields can only be changed by an administrator.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_self_service_profile_privilege_changes on public.profiles;
create trigger prevent_self_service_profile_privilege_changes
  before insert or update on public.profiles
  for each row execute function public.prevent_self_service_profile_privilege_changes();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  clean_username text;
  assigned_role public.user_role := 'USER';
begin
  if new.raw_user_meta_data ->> 'portal_target' = 'directors' then
    clean_username := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
    if clean_username !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then
      raise exception 'Choose a username with 3-30 letters, numbers, dots, underscores or hyphens.';
    end if;
    assigned_role := 'TD';
  end if;

  begin
    insert into public.profiles (id, name, email, username, role, tier, status, verified)
    values (
      new.id,
      coalesce(nullif(btrim(new.raw_user_meta_data ->> 'name'), ''), clean_username, split_part(new.email, '@', 1)),
      new.email,
      clean_username,
      assigned_role,
      'BASIC',
      'ACTIVE',
      false
    )
    on conflict (id) do nothing;
  exception
    when unique_violation then
      raise exception 'That TD username is already in use.';
  end;

  update auth.users u
  set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
    'role', assigned_role,
    'tier', 'BASIC',
    'status', 'ACTIVE',
    'verified', false
  )
  where u.id = new.id;

  return new;
end;
$$;

comment on column public.profiles.username is
  'Case-insensitive unique TD portal username; assigned during email/password signup.';
