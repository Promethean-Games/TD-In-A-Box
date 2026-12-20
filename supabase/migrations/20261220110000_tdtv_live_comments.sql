-- Old rooms may be keyed by reusable channel IDs and cannot be attributed safely.
delete from public.tdtv_comment_rooms;

create or replace function public.tdtv_comment_broadcast_is_live(p_broadcast_id text)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.tdtv_broadcasts b
    where b.broadcast_id::text = p_broadcast_id
      and b.status = 'LIVE'
      and b.heartbeat_at >= now() - interval '90 seconds'
  );
$$;
revoke all on function public.tdtv_comment_broadcast_is_live(text) from public;
grant execute on function public.tdtv_comment_broadcast_is_live(text) to anon, authenticated;

drop policy if exists "public_can_read_tdtv_comment_rooms" on public.tdtv_comment_rooms;
create policy "public_can_read_tdtv_comment_rooms" on public.tdtv_comment_rooms
  for select to anon, authenticated using (public.tdtv_comment_broadcast_is_live(tournament_id));
drop policy if exists "public_can_read_tdtv_comments" on public.tdtv_comments;
create policy "public_can_read_tdtv_comments" on public.tdtv_comments
  for select to anon, authenticated using (public.tdtv_comment_broadcast_is_live(tournament_id));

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

  -- Serialize posting with broadcast transitions and cleanup.
  perform 1 from public.tdtv_broadcasts b
    where b.broadcast_id::text = p_tournament_id and b.status = 'LIVE'
      and b.heartbeat_at >= now() - interval '90 seconds'
    for update;
  if not found then raise exception 'Comments are only available during a live broadcast.'; end if;

  insert into public.tdtv_comment_rooms (tournament_id)
    values (p_tournament_id) on conflict on constraint tdtv_comment_rooms_pkey do nothing;
  select r.closed_at into room_closed_at from public.tdtv_comment_rooms r
    where r.tournament_id = p_tournament_id for update;
  if room_closed_at is not null then raise exception 'Comments are closed for this tournament.'; end if;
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
  return query insert into public.tdtv_comments as c (id, tournament_id, author_id, display_name, body)
    values (p_message_id, p_tournament_id, caller_id, clean_name, clean_body)
    returning c.id, c.tournament_id, c.display_name, c.body, c.created_at;
end;
$$;

create or replace function public.close_tdtv_comment_room(p_tournament_id text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  broadcast_key text;
begin
  if auth.uid() is null then
    raise exception 'Sign in with the tournament owner account to close comments.';
  end if;
  select b.broadcast_id::text into broadcast_key from public.tdtv_broadcasts b
    where b.owner_id = auth.uid() and b.tournament_id = p_tournament_id for update;
  if broadcast_key is null then
    raise exception 'This tournament has no broadcast registered to your account.';
  end if;
  insert into public.tdtv_comment_rooms (tournament_id, closed_at, closed_by)
    values (broadcast_key, now(), auth.uid())
    on conflict (tournament_id) do update
      set closed_at = coalesce(public.tdtv_comment_rooms.closed_at, excluded.closed_at),
          closed_by = coalesce(public.tdtv_comment_rooms.closed_by, excluded.closed_by);
  delete from public.tdtv_comments c where c.tournament_id = broadcast_key;
  return true;
end;
$$;

create or replace function public.clear_tdtv_comments_on_broadcast_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    delete from public.tdtv_comment_rooms where tournament_id = old.broadcast_id::text;
    return old;
  end if;
  if (old.status = 'LIVE' and new.status <> 'LIVE')
    or (old.status = 'LIVE' and new.status = 'LIVE'
      and (old.heartbeat_at is null or old.heartbeat_at < now() - interval '90 seconds')
      and new.heartbeat_at >= now() - interval '90 seconds') then
    update public.tdtv_comment_rooms set closed_at = coalesce(closed_at, now())
      where tournament_id = old.broadcast_id::text;
    delete from public.tdtv_comment_rooms where tournament_id = old.broadcast_id::text;
  end if;
  return new;
end;
$$;
drop trigger if exists clear_tdtv_comments_on_broadcast_change on public.tdtv_broadcasts;
create trigger clear_tdtv_comments_on_broadcast_change
  after update or delete on public.tdtv_broadcasts
  for each row execute function public.clear_tdtv_comments_on_broadcast_change();
