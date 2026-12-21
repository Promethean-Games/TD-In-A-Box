begin;

create or replace function public.end_completed_tournament_broadcast()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status::text = 'COMPLETED' then
    update public.tdtv_broadcasts
      set status = 'ENDED', ended_at = coalesce(ended_at, now()), updated_at = clock_timestamp()
      where owner_id = new.owner_id and tournament_id = new.id::text
        and status not in ('ENDED', 'CANCELLED');
    update public.tdtv_broadcast_directory d
      set status = b.status, ended_at = b.ended_at, updated_at = clock_timestamp()
      from public.tdtv_broadcasts b
      where b.owner_id = new.owner_id and b.tournament_id = new.id::text
        and b.status = 'ENDED' and d.broadcast_id = b.broadcast_id;
  end if;
  return new;
end;
$$;

update public.tdtv_broadcast_directory d
  set status = b.status, ended_at = b.ended_at, updated_at = clock_timestamp()
  from public.tdtv_broadcasts b join public.tournaments t
    on b.owner_id = t.owner_id and b.tournament_id = t.id::text
  where d.broadcast_id = b.broadcast_id and b.status = 'ENDED'
    and t.status::text = 'COMPLETED';

create function public.is_tdtv_channel_tournament_completed(p_channel_id text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.tdtv_broadcast_directory d
    join public.tdtv_broadcasts b on b.broadcast_id = d.broadcast_id
    join public.tournaments t on t.owner_id = b.owner_id and t.id::text = b.tournament_id
    where d.channel_id = p_channel_id and d.status = 'ENDED' and b.status = 'ENDED'
      and t.status::text = 'COMPLETED'
  );
$$;
revoke all on function public.is_tdtv_channel_tournament_completed(text) from public;
grant execute on function public.is_tdtv_channel_tournament_completed(text) to anon, authenticated;

commit;
