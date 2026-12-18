begin;

create table public.director_welcome (
  user_id uuid primary key references auth.users(id) on delete cascade,
  dismissed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.director_welcome enable row level security;
revoke all on public.director_welcome from public, anon, authenticated;
grant select on public.director_welcome to authenticated;
create policy "directors_read_own_welcome" on public.director_welcome
  for select to authenticated using (user_id = auth.uid());

-- Direct client writes remain protected; trusted definer functions execute as their owner.
create or replace function public.prevent_self_service_profile_privilege_changes()
returns trigger language plpgsql security invoker set search_path = public, auth, pg_temp as $$
begin
  if current_user = 'authenticated' and auth.uid() is not null and auth.uid() = new.id then
    if tg_op = 'INSERT' then
      if new.role not in ('USER', 'TD') or new.tier <> 'BASIC' or new.status <> 'ACTIVE'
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

create function public.mark_new_basic_director()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.role = 'TD' and new.tier = 'BASIC' and new.status = 'ACTIVE' then
    insert into public.director_welcome(user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger mark_new_basic_director
  after insert on public.profiles
  for each row execute function public.mark_new_basic_director();
revoke all on function public.mark_new_basic_director() from public, anon, authenticated;

create function public.provision_director(p_onboarding boolean default false)
returns void language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  account auth.users%rowtype;
  profile public.profiles%rowtype;
  metadata jsonb;
  metadata_role text;
  metadata_tier text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  p_onboarding := coalesce(p_onboarding, false);
  select * into strict account from auth.users where id = auth.uid() for update;
  metadata := coalesce(account.raw_app_meta_data, '{}'::jsonb);
  metadata_role := coalesce(metadata->>'role', 'USER');
  metadata_tier := coalesce(metadata->>'tier', 'BASIC');
  if account.banned_until > now() or coalesce(metadata->>'status', 'ACTIVE') <> 'ACTIVE' then
    raise exception 'This account is not active';
  end if;
  select * into profile from public.profiles where id = account.id for update;
  if found then
    if profile.status <> 'ACTIVE' then raise exception 'This account is not active'; end if;
    if profile.role = 'TD' and metadata_role not in ('USER', 'TD') then
      raise exception 'Account identity requires review';
    end if;
    if profile.role = 'USER' and p_onboarding then
      -- Never downgrade or reinterpret an elevated identity from trusted metadata.
      if metadata_role <> 'USER' then raise exception 'Account identity requires review'; end if;
      update public.profiles set role = 'TD', updated_at = now() where id = account.id;
      if profile.tier = 'BASIC' then
        insert into public.director_welcome(user_id) values (account.id) on conflict do nothing;
      end if;
    elsif profile.role <> 'TD' then
      return;
    end if;
  else
    if metadata_role not in ('USER', 'TD') or (metadata_role = 'USER' and not p_onboarding) then
      raise exception 'Account identity requires review';
    end if;
    if metadata_tier not in ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE') then
      raise exception 'Account tier requires review';
    end if;
    insert into public.profiles (id, name, email, role, tier, status, verified, venue_ids, permissions, td_profile_id, td_channel_id)
    values (
      account.id, coalesce(nullif(btrim(account.raw_user_meta_data->>'name'), ''), split_part(account.email, '@', 1)),
      account.email, 'TD', metadata_tier::public.subscription_tier, 'ACTIVE',
      coalesce((metadata->>'verified')::boolean, false),
      array(select jsonb_array_elements_text(coalesce(metadata->'venue_ids', '[]'::jsonb))),
      array(select jsonb_array_elements_text(coalesce(metadata->'permissions', '[]'::jsonb))),
      metadata->>'td_profile_id', nullif(metadata->>'td_channel_id', '')::bigint
    );
  end if;
  select * into strict profile from public.profiles where id = account.id;
  update auth.users set raw_app_meta_data = metadata || jsonb_build_object(
      'role', 'TD', 'tier', profile.tier, 'status', profile.status
    ), updated_at = now()
    where id = account.id;
end;
$$;
revoke all on function public.provision_director(boolean) from public, anon;
grant execute on function public.provision_director(boolean) to authenticated;

create function public.dismiss_director_welcome()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  update public.director_welcome set dismissed_at = coalesce(dismissed_at, now())
    where user_id = auth.uid();
end;
$$;
revoke all on function public.dismiss_director_welcome() from public, anon;
grant execute on function public.dismiss_director_welcome() to authenticated;

commit;
