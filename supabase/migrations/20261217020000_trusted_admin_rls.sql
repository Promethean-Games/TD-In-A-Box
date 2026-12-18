create or replace function public.is_platform_admin_user()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    join public.platform_admin_config pac
      on lower(p.email) = lower(pac.admin_email)
    where p.id = auth.uid()
      and lower(p.email) = 'info@promethean-games.com'
      and p.role = 'PLATFORM_ADMIN'
      and p.status = 'ACTIVE'
      and p.verified = true
      and pac.is_active = true
      and exists (
        select 1
        from auth.users u
        where u.id = p.id
          and lower(u.email) = lower(p.email)
          and u.email_confirmed_at is not null
      )
  );
$$;

revoke all on function public.is_platform_admin_user() from public, anon;
grant execute on function public.is_platform_admin_user() to authenticated;

alter table public.profiles enable row level security;
alter table public.venues enable row level security;
alter table public.tournaments enable row level security;
alter table public.tournament_players enable row level security;
alter table public.broadcast_configs enable row level security;
alter table public.sponsors enable row level security;
alter table public.platform_admin_config enable row level security;

drop policy if exists "platform_admin_can_manage_profiles" on public.profiles;
create policy "platform_admin_can_manage_profiles" on public.profiles
  for all to authenticated
  using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

drop policy if exists "platform_admin_can_manage_venues" on public.venues;
create policy "platform_admin_can_manage_venues" on public.venues
  for all to authenticated
  using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

drop policy if exists "owners_and_platform_admins_can_manage_tournaments" on public.tournaments;
create policy "owners_and_platform_admins_can_manage_tournaments" on public.tournaments
  for all to authenticated
  using (auth.uid() = owner_id or public.is_platform_admin_user())
  with check (auth.uid() = owner_id or public.is_platform_admin_user());

drop policy if exists "owners_and_platform_admins_can_manage_players" on public.tournament_players;
create policy "owners_and_platform_admins_can_manage_players" on public.tournament_players
  for all to authenticated
  using (
    exists (
      select 1
      from public.tournaments t
      where t.id = tournament_id
        and (t.owner_id = auth.uid() or public.is_platform_admin_user())
    )
  )
  with check (
    exists (
      select 1
      from public.tournaments t
      where t.id = tournament_id
        and (t.owner_id = auth.uid() or public.is_platform_admin_user())
    )
  );

drop policy if exists "owners_and_admins_can_manage_broadcast_config" on public.broadcast_configs;
create policy "owners_and_admins_can_manage_broadcast_config" on public.broadcast_configs
  for all to authenticated
  using (
    exists (
      select 1
      from public.tournaments t
      where t.id = tournament_id
        and (t.owner_id = auth.uid() or public.is_platform_admin_user())
    )
  )
  with check (
    exists (
      select 1
      from public.tournaments t
      where t.id = tournament_id
        and (t.owner_id = auth.uid() or public.is_platform_admin_user())
    )
  );

drop policy if exists "platform_admin_can_manage_sponsors" on public.sponsors;
create policy "platform_admin_can_manage_sponsors" on public.sponsors
  for all to authenticated
  using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());

drop policy if exists "platform_admin_config_is_private" on public.platform_admin_config;
create policy "platform_admin_config_is_private" on public.platform_admin_config
  for all to authenticated
  using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user());
