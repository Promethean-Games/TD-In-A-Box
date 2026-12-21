begin;

create table public.player_watch_history (
  user_id uuid not null references auth.users(id) on delete cascade,
  broadcast_id uuid not null,
  channel_id text not null,
  title text not null,
  last_watched_at timestamptz not null default now(),
  primary key (user_id, broadcast_id)
);
create index player_watch_history_recent_idx on public.player_watch_history (user_id, last_watched_at desc);
alter table public.player_watch_history enable row level security;
revoke all on public.player_watch_history from public, anon, authenticated;

create function public.record_player_watch_history()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.user_id is not null then
    insert into public.player_watch_history (user_id, broadcast_id, channel_id, title, last_watched_at)
      select new.user_id, d.broadcast_id, d.channel_id, d.title, new.updated_at
      from public.tdtv_broadcast_directory d
      where d.broadcast_id = new.broadcast_id and d.relay_session_id = new.relay_session_id and d.status = 'LIVE'
    on conflict (user_id, broadcast_id) do update
      set channel_id = excluded.channel_id, title = excluded.title, last_watched_at = excluded.last_watched_at;
    delete from public.player_watch_history h where h.user_id = new.user_id and h.broadcast_id in (
      select prior.broadcast_id from public.player_watch_history prior where prior.user_id = new.user_id
      order by prior.last_watched_at desc, prior.broadcast_id offset 50
    );
  end if;
  return new;
end;
$$;
revoke all on function public.record_player_watch_history() from public, anon, authenticated;
create trigger record_player_watch_history after insert or update on public.tdtv_viewer_presence
  for each row execute function public.record_player_watch_history();

create function public.get_my_player_watch_history()
returns table (broadcast_id uuid, channel_id text, title text, last_watched_at timestamptz, is_live boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'Sign in to view your history.';
  end if;
  return query select h.broadcast_id, h.channel_id, h.title, h.last_watched_at,
    exists (select 1 from public.tdtv_broadcast_directory d
      where d.broadcast_id = h.broadcast_id and d.channel_id = h.channel_id and d.status = 'LIVE'
        and d.heartbeat_at >= now() - interval '90 seconds')
  from public.player_watch_history h where h.user_id = auth.uid()
  order by h.last_watched_at desc, h.broadcast_id limit 50;
end;
$$;

create function public.clear_my_player_watch_history()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'Sign in to clear your history.';
  end if;
  delete from public.player_watch_history where user_id = auth.uid();
end;
$$;

create function public.get_my_player_tournament_history()
returns table (tournament_id text, tournament_name text, status text, player_name text,
  wins integer, losses integer, updated_at timestamptz)
language plpgsql stable security definer set search_path = public, auth, pg_temp as $$
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'Sign in to view your tournament history.';
  end if;
  return query select t.id::text, t.name, t.status, p.display_name, p.wins, p.losses, t.updated_at
    from public.tournament_player_accounts a
    join auth.users u on u.id = a.user_id and u.email_confirmed_at is not null
    join public.tournaments t on t.id::text = a.tournament_id and t.sync_deleted_at is null
    join public.tournament_players p on p.tournament_id = t.id and p.id::text = a.player_id
    where a.user_id = auth.uid()
    order by t.updated_at desc, t.id limit 100;
end;
$$;
revoke all on function public.get_my_player_watch_history() from public, anon;
revoke all on function public.clear_my_player_watch_history() from public, anon;
revoke all on function public.get_my_player_tournament_history() from public, anon;
grant execute on function public.get_my_player_watch_history() to authenticated;
grant execute on function public.clear_my_player_watch_history() to authenticated;
grant execute on function public.get_my_player_tournament_history() to authenticated;

commit;
