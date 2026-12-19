begin;

create table if not exists public.viewer_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null check (length(btrim(first_name)) between 1 and 32),
  last_name text not null check (length(btrim(last_name)) between 1 and 100),
  location text check (location is null or length(btrim(location)) between 1 and 100),
  created_at timestamptz not null default now()
);

alter table public.viewer_profiles enable row level security;
revoke all on public.viewer_profiles from public, anon, authenticated;
grant select on public.viewer_profiles to authenticated;
drop policy if exists "viewers_read_own_profile" on public.viewer_profiles;
create policy "viewers_read_own_profile" on public.viewer_profiles
  for select to authenticated using (user_id = auth.uid());

create or replace function public.create_viewer_profile()
returns trigger language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  first_name text := btrim(new.raw_user_meta_data->>'first_name');
  last_name text := btrim(new.raw_user_meta_data->>'last_name');
  viewer_location text := nullif(btrim(new.raw_user_meta_data->>'location'), '');
begin
  if new.raw_user_meta_data->>'portal_target' is distinct from 'viewer' then return new; end if;
  if first_name is null or length(first_name) not between 1 and 32
    or last_name is null or length(last_name) not between 1 and 100
    or length(viewer_location) > 100 then
    raise exception 'Invalid viewer profile details.';
  end if;
  if not exists (select 1 from public.profiles where id = new.id and role = 'USER') then
    raise exception 'Viewer accounts cannot be director accounts.';
  end if;
  insert into public.viewer_profiles (user_id, first_name, last_name, location)
    values (new.id, first_name, last_name, viewer_location);
  return new;
end;
$$;
drop trigger if exists z_create_viewer_profile on auth.users;
create trigger z_create_viewer_profile after insert on auth.users
  for each row execute function public.create_viewer_profile();
revoke all on function public.create_viewer_profile() from public, anon, authenticated;

create or replace function public.prevent_viewer_role_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.role <> 'USER' and exists (select 1 from public.viewer_profiles where user_id = new.id) then
    raise exception 'Viewer accounts cannot be used as director accounts.';
  end if;
  return new;
end;
$$;
drop trigger if exists prevent_viewer_role_change on public.profiles;
create trigger prevent_viewer_role_change before insert or update of role on public.profiles
  for each row execute function public.prevent_viewer_role_change();
revoke all on function public.prevent_viewer_role_change() from public, anon, authenticated;

create table if not exists public.viewer_signup_attempts (
  created_at timestamptz not null default now()
);
alter table public.viewer_signup_attempts enable row level security;
revoke all on public.viewer_signup_attempts from public, anon, authenticated;

create or replace function public.reserve_viewer_signup()
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtext('viewer_signup_rate_limit'));
  delete from public.viewer_signup_attempts where created_at < now() - interval '1 minute';
  if (select count(*) from public.viewer_signup_attempts) >= 30 then return false; end if;
  insert into public.viewer_signup_attempts default values;
  return true;
end;
$$;
revoke all on function public.reserve_viewer_signup() from public, anon, authenticated;
grant execute on function public.reserve_viewer_signup() to service_role;

alter table public.tdtv_comments
  add column if not exists author_id uuid references auth.users(id) on delete set null;

create or replace function public.post_tdtv_comment(
  p_message_id uuid, p_tournament_id text, p_display_name text, p_body text
)
returns table (id uuid, tournament_id text, display_name text, body text, created_at timestamptz)
language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  caller_id uuid := auth.uid();
  clean_name text;
  clean_body text := btrim(p_body);
  existing_comment public.tdtv_comments%rowtype;
  room_closed_at timestamptz;
begin
  if caller_id is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'Sign in or create a profile before commenting.';
  end if;
  select left(coalesce(v.first_name, nullif(btrim(p.username), ''), nullif(btrim(p.name), '')), 32)
    into clean_name
    from public.profiles p
    left join public.viewer_profiles v on v.user_id = p.id
    where p.id = caller_id and p.status = 'ACTIVE'
      and (v.user_id is not null or p.role in ('TD', 'VENUE_ADMIN', 'PLATFORM_ADMIN'));
  if clean_name is null then raise exception 'An active viewer or TD profile is required to comment.'; end if;
  if p_message_id is null or p_tournament_id is null or length(p_tournament_id) not between 1 and 100 then
    raise exception 'Invalid tournament comment identifiers.';
  end if;
  if clean_body is null or length(clean_body) not between 1 and 300 then
    raise exception 'Comment must contain 1 to 300 characters.';
  end if;

  insert into public.tdtv_comment_rooms (tournament_id)
    values (p_tournament_id) on conflict on constraint tdtv_comment_rooms_pkey do nothing;
  select r.closed_at into room_closed_at from public.tdtv_comment_rooms r
    where r.tournament_id = p_tournament_id for update;
  select c.* into existing_comment from public.tdtv_comments c
    where c.id = p_message_id and c.tournament_id = p_tournament_id;
  if found then
    if existing_comment.author_id is distinct from caller_id then
      raise exception 'This comment belongs to another profile.';
    end if;
    return query select existing_comment.id, existing_comment.tournament_id, existing_comment.display_name,
      existing_comment.body, existing_comment.created_at;
    return;
  end if;
  if room_closed_at is not null then raise exception 'Comments are closed for this tournament.'; end if;
  return query insert into public.tdtv_comments as c (id, tournament_id, author_id, display_name, body)
    values (p_message_id, p_tournament_id, caller_id, clean_name, clean_body)
    returning c.id, c.tournament_id, c.display_name, c.body, c.created_at;
end;
$$;
revoke all on function public.post_tdtv_comment(uuid, text, text, text) from public, anon;
grant execute on function public.post_tdtv_comment(uuid, text, text, text) to authenticated;

commit;
