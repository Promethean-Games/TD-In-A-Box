create table if not exists public.tournament_camera_presence (
  owner_id uuid not null references auth.users(id) on delete cascade,
  tournament_id text not null,
  session_id uuid not null,
  camera_count integer not null check (camera_count between 1 and 32),
  updated_at timestamptz not null default now(),
  primary key (owner_id, tournament_id, session_id)
);

alter table public.tournament_camera_presence enable row level security;
revoke all on public.tournament_camera_presence from public, anon, authenticated;
create index if not exists tournament_camera_presence_lookup_idx
  on public.tournament_camera_presence (tournament_id, updated_at);

create or replace function public.report_tournament_camera_presence(
  p_tournament_id text, p_session_id uuid, p_camera_count integer
)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.director_server_entitled(auth.uid(), 'broadcast.local') then
    raise exception 'An active director with broadcast access is required.';
  end if;
  if p_tournament_id is null or length(btrim(p_tournament_id)) not between 1 and 100
    or p_session_id is null or p_camera_count is null or p_camera_count not between 0 and 32 then
    raise exception 'Invalid camera presence.';
  end if;
  if not exists (
    select 1 from public.tournaments t
    where t.id::text = p_tournament_id and t.owner_id = auth.uid()
      and t.sync_deleted_at is null
  ) then
    raise exception 'Synchronize your tournament before reporting camera connections.';
  end if;
  delete from public.tournament_camera_presence
  where owner_id = auth.uid() and updated_at < now() - interval '1 day';
  if p_camera_count = 0 then
    delete from public.tournament_camera_presence
    where owner_id = auth.uid() and tournament_id = p_tournament_id and session_id = p_session_id;
  else
    insert into public.tournament_camera_presence (owner_id, tournament_id, session_id, camera_count, updated_at)
    values (auth.uid(), p_tournament_id, p_session_id, p_camera_count, clock_timestamp())
    on conflict on constraint tournament_camera_presence_pkey
    do update set camera_count = excluded.camera_count, updated_at = excluded.updated_at;
  end if;
end;
$$;

create or replace function public.admin_tournament_camera_counts(p_tournament_ids text[])
returns table (tournament_id text, camera_count integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin_user() then
    raise exception 'Trusted platform administrator required.';
  end if;
  if p_tournament_ids is null or cardinality(p_tournament_ids) > 100 then
    raise exception 'Invalid tournament list.';
  end if;
  return query
    select p.tournament_id, sum(p.camera_count)::integer
    from public.tournament_camera_presence p
    join public.tournaments t on t.id::text = p.tournament_id and t.owner_id = p.owner_id
    where p.tournament_id = any(p_tournament_ids)
      and t.sync_deleted_at is null
      and p.updated_at > now() - interval '90 seconds'
    group by p.tournament_id;
end;
$$;

revoke all on function public.report_tournament_camera_presence(text, uuid, integer) from public, anon, authenticated;
revoke all on function public.admin_tournament_camera_counts(text[]) from public, anon, authenticated;
grant execute on function public.report_tournament_camera_presence(text, uuid, integer) to authenticated;
grant execute on function public.admin_tournament_camera_counts(text[]) to authenticated;
