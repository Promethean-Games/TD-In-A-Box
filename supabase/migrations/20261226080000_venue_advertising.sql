begin;

-- Location on tournaments is descriptive. This separate, explicitly assigned
-- relationship is the only venue-ownership source used for advertising.
create table public.venue_advertising_events (
  tournament_id text primary key,
  venue_id uuid not null references public.venues(id) on delete restrict,
  manager_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
alter table public.venue_advertising_events enable row level security;
revoke all on public.venue_advertising_events from public, anon, authenticated;

create table public.venue_advertising_branding (
  venue_id uuid primary key references public.venues(id) on delete restrict,
  display_name text not null check (length(btrim(display_name)) between 1 and 100),
  logo_path text,
  website_url text,
  check (logo_path is null or logo_path ~ ('^' || venue_id::text || '/[0-9a-f-]{36}\.(png|jpg|webp)$')),
  check (website_url is null or (length(website_url) <= 2048 and website_url ~ '^https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?([/?#][^[:space:]\\]*)?$'))
);
create table public.venue_advertising_placements (
  venue_id uuid not null references public.venues(id) on delete restrict,
  placement_id text not null check (placement_id in ('TDTV-03', 'TDTV-05', 'TDTV-06', 'TDTV-08')),
  desktop_path text,
  mobile_path text,
  destination_url text,
  alt_text text not null default '' check (length(alt_text) <= 200),
  enabled boolean not null default false,
  admin_disabled boolean not null default false,
  primary key (venue_id, placement_id),
  check (desktop_path is null or desktop_path ~ ('^' || venue_id::text || '/[0-9a-f-]{36}\.(png|jpg|webp)$')),
  check (mobile_path is null or mobile_path ~ ('^' || venue_id::text || '/[0-9a-f-]{36}\.(png|jpg|webp)$')),
  check (destination_url is null or (length(destination_url) <= 2048 and destination_url ~ '^https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?([/?#][^[:space:]\\]*)?$')),
  check (not enabled or (desktop_path is not null and destination_url is not null and length(btrim(alt_text)) > 0))
);
alter table public.venue_advertising_branding enable row level security;
alter table public.venue_advertising_placements enable row level security;
revoke all on public.venue_advertising_branding, public.venue_advertising_placements from public, anon, authenticated;

create function public.venue_advertising_manager(p_venue uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.profiles p join public.venues v on v.id = p_venue
    where p.id = p_user and p.role::text = 'VENUE_ADMIN'
      and p.status::text = 'ACTIVE' and p.tier::text = 'VENUE'
      and v.status::text = 'ACTIVE' and p_venue::text = any(p.venue_ids)
      and exists (select 1 from public.stripe_subscriptions s
        where s.user_id = p.id and s.tier::text = 'VENUE'
          and s.status in ('active', 'trialing')
          and s.current_period_end > now())
  );
$$;
revoke all on function public.venue_advertising_manager(uuid, uuid) from public, anon, authenticated;

create function public.can_upload_venue_advertising(p_venue uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select public.venue_advertising_manager(p_venue, auth.uid());
$$;
revoke all on function public.can_upload_venue_advertising(uuid) from public, anon;
grant execute on function public.can_upload_venue_advertising(uuid) to authenticated;

create function public.list_my_advertising_venues()
returns table (venue_id uuid, name text) language sql stable security definer
set search_path = public, pg_temp as $$
  select v.id, v.name from public.venues v
  where public.venue_advertising_manager(v.id, auth.uid()) order by v.name, v.id;
$$;
revoke all on function public.list_my_advertising_venues() from public, anon;
grant execute on function public.list_my_advertising_venues() to authenticated;

create function public.assign_venue_advertising_event(p_tournament_id text, p_venue_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.venue_advertising_manager(p_venue_id, auth.uid()) then
    raise exception 'An active authorized Venue manager is required.';
  end if;
  if not exists (select 1 from public.tournaments t where t.id::text = p_tournament_id
      and t.owner_id = auth.uid() and t.event_type in ('STANDARD', 'STANDALONE_MATCH')
      and t.sync_deleted_at is null) then
    raise exception 'An owned, synchronized tournament or match is required.';
  end if;
  insert into public.venue_advertising_events(tournament_id, venue_id, manager_id)
    values (p_tournament_id, p_venue_id, auth.uid())
    on conflict (tournament_id) do nothing;
  if not exists (select 1 from public.venue_advertising_events e
      where e.tournament_id = p_tournament_id and e.venue_id = p_venue_id and e.manager_id = auth.uid()) then
    raise exception 'Event is already assigned to a different venue.';
  end if;
end;
$$;
revoke all on function public.assign_venue_advertising_event(text, uuid) from public, anon;
grant execute on function public.assign_venue_advertising_event(text, uuid) to authenticated;

create function public.get_venue_advertising_settings(p_venue_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.venue_advertising_manager(p_venue_id, auth.uid())
    and not public.is_platform_admin_user() then
    raise exception 'Venue advertising access denied.';
  end if;
  return jsonb_build_object(
    'branding', (select to_jsonb(b) from public.venue_advertising_branding b where b.venue_id = p_venue_id),
    'placements', coalesce((select jsonb_agg(to_jsonb(a) order by a.placement_id)
      from public.venue_advertising_placements a where a.venue_id = p_venue_id), '[]'::jsonb));
end;
$$;
revoke all on function public.get_venue_advertising_settings(uuid) from public, anon;
grant execute on function public.get_venue_advertising_settings(uuid) to authenticated;

create function public.save_venue_advertising_branding(p_venue_id uuid, p_name text, p_logo_path text, p_website text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.venue_advertising_manager(p_venue_id, auth.uid()) then
    raise exception 'Venue advertising access denied.';
  end if;
  insert into public.venue_advertising_branding(venue_id, display_name, logo_path, website_url)
    values (p_venue_id, p_name, nullif(p_logo_path, ''), nullif(p_website, ''))
    on conflict (venue_id) do update set display_name = excluded.display_name,
      logo_path = excluded.logo_path, website_url = excluded.website_url;
end;
$$;
revoke all on function public.save_venue_advertising_branding(uuid, text, text, text) from public, anon;
grant execute on function public.save_venue_advertising_branding(uuid, text, text, text) to authenticated;

create function public.save_venue_advertising_placement(p_venue_id uuid, p_placement_id text,
  p_desktop text, p_mobile text, p_destination text, p_alt text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.venue_advertising_manager(p_venue_id, auth.uid()) then
    raise exception 'Venue advertising access denied.';
  end if;
  insert into public.venue_advertising_placements
    (venue_id, placement_id, desktop_path, mobile_path, destination_url, alt_text, enabled)
  values (p_venue_id, p_placement_id, nullif(p_desktop, ''), nullif(p_mobile, ''),
    nullif(p_destination, ''), coalesce(p_alt, ''), p_enabled)
  on conflict (venue_id, placement_id) do update set desktop_path = excluded.desktop_path,
    mobile_path = excluded.mobile_path, destination_url = excluded.destination_url,
    alt_text = excluded.alt_text, enabled = excluded.enabled;
end;
$$;
revoke all on function public.save_venue_advertising_placement(uuid, text, text, text, text, text, boolean) from public, anon;
grant execute on function public.save_venue_advertising_placement(uuid, text, text, text, text, text, boolean) to authenticated;

create function public.admin_list_venue_advertising()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('venue_id', v.id, 'name', v.name,
    'settings', public.get_venue_advertising_settings(v.id)) order by v.name)
    from public.venues v where exists (select 1 from public.venue_advertising_branding b where b.venue_id = v.id)
       or exists (select 1 from public.venue_advertising_placements a where a.venue_id = v.id)), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_venue_advertising() from public, anon;
grant execute on function public.admin_list_venue_advertising() to authenticated;

create function public.admin_disable_venue_advertising(p_venue_id uuid, p_placement_id text, p_disabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare prior boolean;
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  select admin_disabled into prior from public.venue_advertising_placements
    where venue_id = p_venue_id and placement_id = p_placement_id for update;
  if not found or p_disabled is null then raise exception 'Advertising placement not found.'; end if;
  update public.venue_advertising_placements set admin_disabled = p_disabled
    where venue_id = p_venue_id and placement_id = p_placement_id;
  perform public.append_platform_admin_audit_event('advertising', 'venue_advertisement_moderated',
    'venue_placement', p_venue_id::text || ':' || p_placement_id, 'success', null,
    jsonb_build_object('disabled', prior), jsonb_build_object('disabled', p_disabled));
end;
$$;
revoke all on function public.admin_disable_venue_advertising(uuid, text, boolean) from public, anon;
grant execute on function public.admin_disable_venue_advertising(uuid, text, boolean) to authenticated;

create function public.get_tdtv_venue_advertising(p_broadcast_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('branding', (select jsonb_build_object('display_name', x.display_name,
      'logo_path', x.logo_path, 'website_url', x.website_url)
      from public.venue_advertising_branding x where x.venue_id = e.venue_id),
    'placements', coalesce((select jsonb_agg(jsonb_build_object('placement_id', a.placement_id,
      'desktop_path', a.desktop_path, 'mobile_path', a.mobile_path, 'destination_url', a.destination_url,
      'alt_text', a.alt_text)) from public.venue_advertising_placements a
      where a.venue_id = e.venue_id and a.enabled and not a.admin_disabled), '[]'::jsonb))
  from public.tdtv_broadcast_directory d
  join public.tdtv_broadcasts b on b.broadcast_id = d.broadcast_id
  join public.venue_advertising_events e on e.tournament_id = b.tournament_id and e.manager_id = b.owner_id
  join public.tournaments t on t.id::text = e.tournament_id and t.owner_id = e.manager_id
  where d.broadcast_id = p_broadcast_id and t.sync_deleted_at is null
    and public.venue_advertising_manager(e.venue_id, e.manager_id);
$$;
revoke all on function public.get_tdtv_venue_advertising(uuid) from public;
grant execute on function public.get_tdtv_venue_advertising(uuid) to anon, authenticated;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('venue-advertising', 'venue-advertising', true, 2097152, array['image/png', 'image/jpeg', 'image/webp']);
create policy public_reads_venue_advertising_assets on storage.objects for select to anon, authenticated
  using (bucket_id = 'venue-advertising');
create policy venue_manager_uploads_advertising_assets on storage.objects for insert to authenticated
  with check (bucket_id = 'venue-advertising'
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$'
    and public.can_upload_venue_advertising(split_part(name, '/', 1)::uuid));

commit;
