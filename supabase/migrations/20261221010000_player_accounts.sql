begin;

create table if not exists public.player_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  universal_profile_id text unique,
  display_name text not null check (length(btrim(display_name)) between 1 and 100),
  first_name text not null check (length(btrim(first_name)) between 1 and 32),
  last_name text not null check (length(btrim(last_name)) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.player_profiles enable row level security;
revoke all on public.player_profiles from public, anon, authenticated;

create table if not exists public.tournament_player_accounts (
  tournament_id text not null,
  player_id text not null,
  universal_profile_id text,
  user_id uuid references auth.users(id) on delete set null,
  email text not null check (length(btrim(email)) between 3 and 254),
  status text not null check (status in ('INVITED', 'VERIFIED', 'LINKED')),
  invited_at timestamptz not null default now(),
  claimed_at timestamptz,
  primary key (tournament_id, player_id)
);

alter table public.tournament_player_accounts enable row level security;
revoke all on public.tournament_player_accounts from public, anon, authenticated;

create or replace function public.create_player_profile()
returns trigger language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  player_name text := btrim(coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)));
  first_name text := btrim(coalesce(new.raw_user_meta_data->>'first_name', player_name));
  last_name text := btrim(coalesce(new.raw_user_meta_data->>'last_name', ''));
begin
  if new.raw_user_meta_data->>'portal_target' is distinct from 'players' then return new; end if;
  if first_name is null or length(first_name) not between 1 and 32
    or length(last_name) > 100 then
    raise exception 'Invalid player profile details.';
  end if;
  insert into public.player_profiles (user_id, universal_profile_id, display_name, first_name, last_name)
  values (
    new.id,
    nullif(btrim(new.raw_user_meta_data->>'universal_profile_id'), ''),
    player_name,
    first_name,
    coalesce(nullif(last_name, ''), 'Player')
  )
  on conflict (user_id) do update set
    universal_profile_id = coalesce(excluded.universal_profile_id, public.player_profiles.universal_profile_id),
    display_name = excluded.display_name,
    first_name = excluded.first_name,
    last_name = excluded.last_name,
    updated_at = now();
  return new;
end;
$$;

drop trigger if exists z_create_player_profile on auth.users;
create trigger z_create_player_profile
  after insert on auth.users
  for each row execute function public.create_player_profile();
revoke all on function public.create_player_profile() from public, anon, authenticated;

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
  select left(coalesce(
    pp.display_name,
    v.first_name,
    nullif(btrim(p.username), ''),
    nullif(btrim(p.name), '')
  ), 32)
    into clean_name
    from public.profiles p
    left join public.viewer_profiles v on v.user_id = p.id
    left join public.player_profiles pp on pp.user_id = p.id
    where p.id = caller_id and p.status = 'ACTIVE'
      and (v.user_id is not null or pp.user_id is not null or p.role in ('TD', 'VENUE_ADMIN', 'PLATFORM_ADMIN'));
  if clean_name is null then raise exception 'An active player, viewer or TD profile is required to comment.'; end if;
  if p_message_id is null or p_tournament_id is null or length(p_tournament_id) not between 1 and 100 then
    raise exception 'Invalid tournament comment identifiers.';
  end if;
  if clean_body is null or length(clean_body) not between 1 and 300 then
    raise exception 'Comment must contain 1 to 300 characters.';
  end if;

  perform 1 from public.tdtv_broadcasts b
    where b.broadcast_id::text = p_tournament_id and b.status = 'LIVE'
      and b.heartbeat_at >= now() - interval '90 seconds'
    for update;
  if not found then raise exception 'Comments are only available during a live broadcast.'; end if;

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
