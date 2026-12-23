begin;

create function public.get_my_open_standalone_matches()
returns setof jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.director_server_entitled(auth.uid(), 'tournament.basic') then
    raise exception 'An active director account is required.';
  end if;
  return query
    select jsonb_build_object('tournamentId', m.tournament_id, 'details', m.details, 'score', m.score,
      'status', m.status, 'version', m.version, 'createdAt', m.created_at,
      'updatedAt', m.updated_at, 'completedAt', m.completed_at)
    from public.standalone_matches m
    where m.owner_id = auth.uid() and (m.status <> 'COMPLETED' or exists (
      select 1 from public.tdtv_broadcasts b
      where b.tournament_id = m.tournament_id::text and b.owner_id = m.owner_id
        and b.status in ('LIVE', 'STANDBY', 'INTERRUPTED')
    ))
    order by (m.details->>'scheduledStart')::timestamptz, m.tournament_id;
end;
$$;

revoke all on function public.get_my_open_standalone_matches() from public, anon, authenticated;
grant execute on function public.get_my_open_standalone_matches() to authenticated;

commit;
