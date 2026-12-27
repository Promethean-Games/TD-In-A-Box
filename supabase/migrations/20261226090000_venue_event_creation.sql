begin;

create function public.save_director_tournament_with_venue(
  p_owner_id uuid, p_id uuid, p_expected_revision bigint, p_snapshot jsonb,
  p_delete boolean, p_venue_id uuid
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  existed boolean;
  outcome jsonb;
begin
  if auth.uid() is null or auth.uid() is distinct from p_owner_id then
    raise exception 'An active director account is required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('venue-event:' || p_id::text, 0));
  select exists (select 1 from public.tournaments t where t.id::text = p_id::text) into existed;
  if not existed and p_venue_id is not null
      and not public.venue_advertising_manager(p_venue_id, auth.uid()) then
    raise exception 'An active authorized Venue manager is required.';
  end if;
  outcome := public.save_director_tournament(p_owner_id, p_id, p_expected_revision, p_snapshot, p_delete);
  if not existed and not p_delete and outcome->>'status' = 'saved' and p_venue_id is not null then
    perform public.assign_venue_advertising_event(p_id::text, p_venue_id);
  end if;
  return outcome;
end;
$$;
revoke all on function public.save_director_tournament_with_venue(uuid, uuid, bigint, jsonb, boolean, uuid)
  from public, anon;
grant execute on function public.save_director_tournament_with_venue(uuid, uuid, bigint, jsonb, boolean, uuid)
  to authenticated;

commit;
