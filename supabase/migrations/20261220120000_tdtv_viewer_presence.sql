begin;

create table public.tdtv_viewer_presence (
  session_id uuid primary key,
  broadcast_id uuid not null,
  relay_session_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index tdtv_viewer_presence_broadcast_idx
  on public.tdtv_viewer_presence (broadcast_id, relay_session_id, updated_at);
create index tdtv_viewer_presence_updated_at_idx on public.tdtv_viewer_presence (updated_at);
alter table public.tdtv_viewer_presence enable row level security;
revoke all on public.tdtv_viewer_presence from public, anon, authenticated;

create function public.report_tdtv_viewer_presence(
  p_session_id uuid, p_broadcast_id uuid, p_relay_session_id uuid, p_watching boolean
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_session_id is null or p_broadcast_id is null or p_relay_session_id is null or p_watching is null then
    raise exception 'Invalid viewer presence.';
  end if;
  if not p_watching then
    delete from public.tdtv_viewer_presence
      where session_id = p_session_id and broadcast_id = p_broadcast_id and relay_session_id = p_relay_session_id;
    return;
  end if;
  if not exists (
    select 1 from public.tdtv_broadcast_directory d
    where d.broadcast_id = p_broadcast_id and d.relay_session_id = p_relay_session_id and d.status = 'LIVE'
  ) then
    raise exception 'The broadcast session is not live.';
  end if;
  delete from public.tdtv_viewer_presence where updated_at < now() - interval '1 day';
  insert into public.tdtv_viewer_presence (session_id, broadcast_id, relay_session_id, user_id, updated_at)
    values (p_session_id, p_broadcast_id, p_relay_session_id,
      case when coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then null else auth.uid() end,
      clock_timestamp())
  on conflict (session_id) do update
    set broadcast_id = excluded.broadcast_id, relay_session_id = excluded.relay_session_id,
        user_id = excluded.user_id, updated_at = excluded.updated_at;
end;
$$;

create function public.tdtv_broadcast_viewer_count(p_broadcast_id uuid)
returns integer language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin_user() and not exists (
    select 1 from public.tdtv_broadcasts b
    where b.broadcast_id = p_broadcast_id and b.owner_id = auth.uid()
  ) then
    raise exception 'Broadcast owner or trusted platform administrator required.';
  end if;
  return (
    select count(*)::integer from public.tdtv_viewer_presence p
    join public.tdtv_broadcast_directory d
      on d.broadcast_id = p.broadcast_id and d.relay_session_id = p.relay_session_id
    where p.broadcast_id = p_broadcast_id and d.status = 'LIVE'
      and p.updated_at > now() - interval '90 seconds'
  );
end;
$$;

create function public.admin_tdtv_viewers()
returns table (broadcast_id uuid, channel_number text, title text, user_id uuid, display_name text, email text)
language plpgsql stable security definer set search_path = public, auth, pg_temp as $$
begin
  if not public.is_platform_admin_user() then
    raise exception 'Trusted platform administrator required.';
  end if;
  return query
    select d.broadcast_id, d.channel_number, d.title, p.user_id,
      coalesce(nullif(btrim(concat_ws(' ', v.first_name, v.last_name)), ''),
        nullif(btrim(prof.name), ''), nullif(btrim(prof.username), ''), 'Signed-in viewer'),
      u.email
    from public.tdtv_viewer_presence p
    join public.tdtv_broadcast_directory d
      on d.broadcast_id = p.broadcast_id and d.relay_session_id = p.relay_session_id
    left join auth.users u on u.id = p.user_id
    left join public.profiles prof on prof.id = p.user_id
    left join public.viewer_profiles v on v.user_id = p.user_id
    where d.status = 'LIVE' and p.updated_at > now() - interval '90 seconds'
    order by d.channel_number, p.updated_at desc;
end;
$$;

revoke all on function public.report_tdtv_viewer_presence(uuid, uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.tdtv_broadcast_viewer_count(uuid) from public, anon, authenticated;
revoke all on function public.admin_tdtv_viewers() from public, anon, authenticated;
grant execute on function public.report_tdtv_viewer_presence(uuid, uuid, uuid, boolean) to anon, authenticated;
grant execute on function public.tdtv_broadcast_viewer_count(uuid) to authenticated;
grant execute on function public.admin_tdtv_viewers() to authenticated;

commit;
