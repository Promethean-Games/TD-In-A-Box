create table if not exists public.tdtv_comment_rooms (
  tournament_id text primary key check (length(tournament_id) between 1 and 100),
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.tdtv_comments (
  id uuid primary key,
  tournament_id text not null references public.tdtv_comment_rooms(tournament_id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (length(display_name) between 1 and 32 and length(btrim(display_name)) > 0),
  body text not null check (length(body) between 1 and 300 and length(btrim(body)) > 0),
  created_at timestamptz not null default now()
);

alter table public.tdtv_comments
  add column if not exists author_id uuid references auth.users(id) on delete cascade;

create index if not exists tdtv_comments_tournament_created_at_idx
  on public.tdtv_comments (tournament_id, created_at desc);

alter table public.tdtv_comment_rooms enable row level security;
alter table public.tdtv_comments enable row level security;

drop policy if exists "public_can_read_tdtv_comment_rooms" on public.tdtv_comment_rooms;
create policy "public_can_read_tdtv_comment_rooms"
  on public.tdtv_comment_rooms for select to anon, authenticated using (true);

drop policy if exists "public_can_read_tdtv_comments" on public.tdtv_comments;
create policy "public_can_read_tdtv_comments"
  on public.tdtv_comments for select to anon, authenticated using (true);

revoke all on public.tdtv_comment_rooms from anon, authenticated;
revoke all on public.tdtv_comments from anon, authenticated;
grant select on public.tdtv_comment_rooms to anon, authenticated;
grant select on public.tdtv_comments to anon, authenticated;

create or replace function public.post_tdtv_comment(
  p_message_id uuid,
  p_tournament_id text,
  p_display_name text,
  p_body text
)
returns table (id uuid, tournament_id text, display_name text, body text, created_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  existing_comment public.tdtv_comments%rowtype;
  room_closed_at timestamptz;
  author_id uuid := auth.uid();
  clean_name text;
  clean_body text := btrim(p_body);
begin
  if author_id is null then
    raise exception 'Sign in or create a profile before commenting.';
  end if;

  select coalesce(nullif(btrim(p.username), ''), nullif(btrim(p.name), ''))
  into clean_name
  from public.profiles p
  where p.id = author_id and p.status = 'ACTIVE';
  if clean_name is null then
    raise exception 'Create an active profile before commenting.';
  end if;

  if p_message_id is null
    or p_tournament_id is null
    or length(p_tournament_id) < 1
    or length(p_tournament_id) > 100 then
    raise exception 'Invalid tournament comment identifiers.';
  end if;

  if clean_name is null or length(clean_name) < 1 or length(clean_name) > 32 then
    raise exception 'Display name must contain 1 to 32 characters.';
  end if;
  if clean_body is null or length(clean_body) < 1 or length(clean_body) > 300 then
    raise exception 'Comment must contain 1 to 300 characters.';
  end if;

  select c.* into existing_comment
  from public.tdtv_comments c
  where c.id = p_message_id and c.tournament_id = p_tournament_id;
  if found then
    if existing_comment.author_id is not null and existing_comment.author_id <> author_id then
      raise exception 'This comment belongs to another profile.';
    end if;
    return query select existing_comment.id, existing_comment.tournament_id, existing_comment.display_name, existing_comment.body, existing_comment.created_at;
    return;
  end if;

  insert into public.tdtv_comment_rooms (tournament_id)
  values (p_tournament_id)
  on conflict (tournament_id) do nothing;

  select r.closed_at into room_closed_at
  from public.tdtv_comment_rooms r
  where r.tournament_id = p_tournament_id
  for update;
  if room_closed_at is not null then
    raise exception 'Comments are closed for this tournament.';
  end if;

  select c.* into existing_comment
  from public.tdtv_comments c
  where c.id = p_message_id and c.tournament_id = p_tournament_id;
  if found then
    if existing_comment.author_id is not null and existing_comment.author_id <> author_id then
      raise exception 'This comment belongs to another profile.';
    end if;
    return query select existing_comment.id, existing_comment.tournament_id, existing_comment.display_name, existing_comment.body, existing_comment.created_at;
    return;
  end if;

  return query insert into public.tdtv_comments as inserted (id, tournament_id, author_id, display_name, body)
  values (p_message_id, p_tournament_id, author_id, clean_name, clean_body)
  returning inserted.id, inserted.tournament_id, inserted.display_name, inserted.body, inserted.created_at;
end;
$$;

create or replace function public.close_tdtv_comment_room(p_tournament_id text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in with the tournament owner account to close comments.';
  end if;

  if p_tournament_id is null
    or length(p_tournament_id) < 1
    or length(p_tournament_id) > 100 then
    raise exception 'Invalid tournament identifier.';
  end if;

  if not exists (
    select 1
    from public.tournaments t
    where t.id::text = p_tournament_id
      and (
        t.owner_id = auth.uid()
      )
  ) then
    raise exception 'This tournament is not registered to your account on the server; comments cannot be closed by this client.';
  end if;

  insert into public.tdtv_comment_rooms (tournament_id, closed_at, closed_by)
  values (p_tournament_id, now(), auth.uid())
  on conflict (tournament_id) do update
    set closed_at = coalesce(public.tdtv_comment_rooms.closed_at, excluded.closed_at),
        closed_by = coalesce(public.tdtv_comment_rooms.closed_by, excluded.closed_by);

  return true;
end;
$$;

revoke all on function public.post_tdtv_comment(uuid, text, text, text) from public;
revoke execute on function public.post_tdtv_comment(uuid, text, text, text) from anon;
grant execute on function public.post_tdtv_comment(uuid, text, text, text) to authenticated;

revoke all on function public.close_tdtv_comment_room(text) from public, anon;
grant execute on function public.close_tdtv_comment_room(text) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.tdtv_comments;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication is unavailable; enable Postgres Changes for TDTV comments manually.';
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.tdtv_comment_rooms;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication is unavailable; enable Postgres Changes for TDTV comment rooms manually.';
end;
$$;
