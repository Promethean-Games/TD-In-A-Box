-- Serialize standalone retries with the existing go-live transaction and retain
-- an already-live session instead of replacing its relay token.
create function public.go_live_standalone_match(p_payload jsonb)
returns setof public.tdtv_broadcasts
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  tournament_key text := nullif(btrim(p_payload ->> 'tournament_id'), '');
  channel_key text := nullif(btrim(p_payload ->> 'channel_id'), '');
  existing public.tdtv_broadcasts%rowtype;
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then
    raise exception 'An active TD or Venue Admin with the required TDTV entitlement is required.';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' or tournament_key is null or channel_key is null then
    raise exception 'A valid channel and standalone tournament are required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || tournament_key, 0));
  if not exists (
    select 1 from public.tournaments t
    join public.standalone_matches m on m.tournament_id = t.id and m.owner_id = t.owner_id
    where t.id::text = tournament_key and t.owner_id = auth.uid()
      and t.event_type = 'STANDALONE_MATCH' and t.sync_deleted_at is null
  ) then
    raise exception 'Standalone match not found for the signed-in director.';
  end if;
  select b.* into existing from public.tdtv_broadcasts b
    where b.owner_id = auth.uid() and b.tournament_id = tournament_key for update;
  if existing.broadcast_id is not null and existing.channel_id <> channel_key then
    raise exception 'This tournament is already published on a different TDTV channel.';
  end if;
  if existing.status = 'LIVE' then
    return next existing;
    return;
  end if;
  return query select * from public.go_live_tdtv_broadcast(p_payload);
end;
$$;

revoke all on function public.go_live_standalone_match(jsonb) from public, anon, authenticated;
grant execute on function public.go_live_standalone_match(jsonb) to authenticated;
