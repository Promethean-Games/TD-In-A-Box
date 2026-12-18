begin;

create function public.director_server_entitled(p_user_id uuid, p_feature text)
returns boolean language sql stable security definer set search_path = public, auth, pg_temp as $$
  select exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = p_user_id and (p_user_id = auth.uid() or public.is_platform_admin_user()) and p.status = 'ACTIVE'
      and (u.banned_until is null or u.banned_until <= now())
      and (
        public.is_platform_admin_user()
        or (p.role in ('TD', 'VENUE_ADMIN') and case p_feature
          when 'tournament.basic' then true
          when 'tournament.advanced' then p.tier in ('PRO', 'PRO_PLUS', 'VENUE')
          when 'broadcast.local' then p.tier in ('PRO', 'PRO_PLUS', 'VENUE')
          when 'broadcast.tdtv' then p.tier in ('PRO_PLUS', 'VENUE')
          else false end)
      )
  );
$$;
revoke all on function public.director_server_entitled(uuid, text) from public, anon, authenticated;

create or replace function public.can_manage_tdtv_broadcasts()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select public.director_server_entitled(auth.uid(), 'broadcast.tdtv');
$$;

create function public.enforce_tournament_plan()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.director_server_entitled(new.owner_id, 'tournament.basic') then
    raise exception 'An active director account is required.';
  end if;
  if not public.director_server_entitled(new.owner_id, 'tournament.advanced') then
    if (tg_op = 'INSERT' or new.format is distinct from old.format or new.owner_id is distinct from old.owner_id)
      and new.format in ('MODIFIED_ELIMINATION', 'CHIP_TOURNAMENT') then
      raise exception 'This tournament format requires Pro or higher.';
    end if;
    if (tg_op = 'INSERT' or new.is_template is distinct from old.is_template or new.owner_id is distinct from old.owner_id)
      and new.is_template then
      raise exception 'Tournament templates require Pro or higher.';
    end if;
  end if;
  return new;
end;
$$;
create trigger enforce_tournament_plan before insert or update on public.tournaments
  for each row execute function public.enforce_tournament_plan();
revoke all on function public.enforce_tournament_plan() from public, anon, authenticated;

drop policy if exists "owners_and_platform_admins_can_manage_tournaments" on public.tournaments;
create policy "owners_and_platform_admins_can_manage_tournaments" on public.tournaments for all to authenticated
  using (public.is_platform_admin_user() or (owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic')))
  with check (public.is_platform_admin_user() or (owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic')));

drop policy if exists "owners_and_platform_admins_can_manage_players" on public.tournament_players;
create policy "owners_and_platform_admins_can_manage_players" on public.tournament_players for all to authenticated
  using (exists (select 1 from public.tournaments t where t.id = tournament_id
    and (public.is_platform_admin_user() or (t.owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic')))))
  with check (exists (select 1 from public.tournaments t where t.id = tournament_id
    and (public.is_platform_admin_user() or (t.owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic')))));

drop policy if exists "owners_and_admins_can_manage_broadcast_config" on public.broadcast_configs;
create policy "owners_read_broadcast_config" on public.broadcast_configs for select to authenticated
  using (exists (select 1 from public.tournaments t where t.id = tournament_id
    and (public.is_platform_admin_user() or (t.owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic')))));
create policy "owners_delete_broadcast_config" on public.broadcast_configs for delete to authenticated
  using (exists (select 1 from public.tournaments t where t.id = tournament_id
    and (public.is_platform_admin_user() or (t.owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic')))));
create policy "entitled_directors_insert_broadcast_config" on public.broadcast_configs for insert to authenticated
  with check (exists (select 1 from public.tournaments t where t.id = tournament_id
    and (public.is_platform_admin_user() or (t.owner_id = auth.uid() and public.director_server_entitled(t.owner_id, 'broadcast.local')))));
create policy "entitled_directors_update_broadcast_config" on public.broadcast_configs for update to authenticated
  using (exists (select 1 from public.tournaments t where t.id = tournament_id
    and (public.is_platform_admin_user() or (t.owner_id = auth.uid() and public.director_server_entitled(t.owner_id, 'broadcast.local')))))
  with check (exists (select 1 from public.tournaments t where t.id = tournament_id
    and (public.is_platform_admin_user() or (t.owner_id = auth.uid() and public.director_server_entitled(t.owner_id, 'broadcast.local')))));

-- Policy expressions run as the caller and need execution access to this read-only check.
grant execute on function public.director_server_entitled(uuid, text) to authenticated;

commit;
