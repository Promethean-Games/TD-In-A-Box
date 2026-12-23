begin;

drop function if exists public.get_tdtv_broadcast_directory();
create function public.get_tdtv_broadcast_directory()
returns table (
  broadcast_id uuid, channel_id text, channel_number text, title text, venue_name text,
  format text, time_zone text, public_info jsonb, scheduled_start_at timestamptz,
  scheduled_end_at timestamptz, status text, started_at timestamptz, ended_at timestamptz,
  heartbeat_at timestamptz, updated_at timestamptz, relay_session_id uuid, camera_available boolean
)
language sql stable security definer set search_path = public, pg_temp as $$
  select d.broadcast_id, d.channel_id, d.channel_number, d.title, d.venue_name, d.format, d.time_zone,
    d.public_info, d.scheduled_start_at, d.scheduled_end_at,
    case when d.status = 'LIVE' and (d.heartbeat_at is null or d.heartbeat_at < now() - interval '90 seconds')
      then 'INTERRUPTED' else d.status end,
    d.started_at, d.ended_at, d.heartbeat_at, d.updated_at, d.relay_session_id,
    exists (
      select 1
      from public.tdtv_broadcasts b
      join public.tournaments t on t.id::text = b.tournament_id and t.owner_id = b.owner_id
      join public.tournament_camera_presence p on p.owner_id = b.owner_id and p.tournament_id = b.tournament_id
      where b.broadcast_id = d.broadcast_id and b.status = 'LIVE'
        and b.relay_session_id = d.relay_session_id
        and t.sync_deleted_at is null and t.status::text <> 'COMPLETED'
        and p.camera_count > 0 and p.updated_at > now() - interval '90 seconds'
    )
  from public.tdtv_broadcast_directory d order by d.scheduled_start_at, d.channel_id;
$$;
revoke all on function public.get_tdtv_broadcast_directory() from public, anon, authenticated;
grant execute on function public.get_tdtv_broadcast_directory() to anon, authenticated;

commit;
