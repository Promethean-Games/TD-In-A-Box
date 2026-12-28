begin;

create function public.list_tournament_notification_roster(p_tournament_id uuid)
returns table(player_id text, alert_status text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  tournament public.tournaments%rowtype;
begin
  select * into tournament from public.tournaments where id::text = p_tournament_id::text;
  if not found or auth.uid() is null or tournament.owner_id is distinct from auth.uid()
    or public.director_server_entitled(auth.uid(), 'tournament.basic') is not true then
    raise exception 'An authorized tournament director is required.';
  end if;

  return query
    select p->>'id',
      case
        when ack.player_id is not null then 'acknowledged'
        when s.credential_hash is null then 'not_enrolled'
        when q.finished_at is null and q.expires_at > now()
          and (q.attempts < 4 or q.leased_until > now()) then 'queued'
        when q.outcome = 'accepted' then 'accepted'
        when q.outcome in ('failed', 'expired') or
          (q.finished_at is null and (q.expires_at <= now() or q.attempts >= 4)) then 'failed'
        else 'enabled'
      end
    from jsonb_array_elements(case when jsonb_typeof(tournament.sync_snapshot->'players') = 'array'
      then tournament.sync_snapshot->'players' else '[]'::jsonb end) p
    left join public.tournament_notification_credentials c
      on c.tournament_id = p_tournament_id::text and c.player_id = p->>'id'
      and c.revoked_at is null and c.expires_at > now()
    left join public.tournament_push_subscriptions s on s.credential_hash = c.credential_hash
    left join lateral (
      select j.finished_at, j.expires_at, j.attempts, j.outcome, j.leased_until
      from public.tournament_push_queue j where j.credential_hash = c.credential_hash
      order by j.id desc limit 1
    ) q on true
    left join public.list_tournament_notification_acknowledgments(p_tournament_id) ack
      on ack.player_id = p->>'id'
    where nullif(p->>'id', '') is not null;
end;
$$;
revoke all on function public.list_tournament_notification_roster(uuid) from public, anon;
grant execute on function public.list_tournament_notification_roster(uuid) to authenticated;

commit;
