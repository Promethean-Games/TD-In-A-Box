begin;

create or replace function public.director_server_entitled(p_user_id uuid, p_feature text)
returns boolean language sql stable security definer set search_path = public, auth, pg_temp as $$
  select exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = p_user_id and (p_user_id = auth.uid() or public.is_platform_admin_user())
      and p.status = 'ACTIVE'
      and (u.banned_until is null or u.banned_until <= now())
      and (public.is_platform_admin_user() or
        ((p.role in ('TD', 'VENUE_ADMIN') or
          (p.role = 'USER' and exists (select 1 from public.director_access_grants g where g.user_id = p.id)))
          and case p_feature
            when 'tournament.basic' then true
            when 'tournament.advanced' then p.tier in ('PRO', 'PRO_PLUS', 'VENUE')
            when 'broadcast.local' then p.tier in ('PRO', 'PRO_PLUS', 'VENUE')
            when 'broadcast.tdtv' then p.tier in ('PRO_PLUS', 'VENUE')
            else false end)
        and (p.role <> 'VENUE_ADMIN' or (p.tier = 'VENUE' and exists (
          select 1 from public.stripe_subscriptions s
          where s.user_id = p.id and s.tier = 'VENUE'
            and s.status in ('active', 'trialing') and s.current_period_end > now()
        ))))
  );
$$;
revoke all on function public.director_server_entitled(uuid, text) from public, anon, authenticated;
grant execute on function public.director_server_entitled(uuid, text) to authenticated;

create function public.list_venue_portal_venues()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', v.id,
    'name', v.name,
    'slug', v.slug,
    'contact_email', v.contact_email,
    'region', v.region,
    'status', v.status::text,
    'can_manage', public.venue_advertising_manager(v.id, auth.uid())
  ) order by lower(v.name), v.id), '[]'::jsonb)
  from public.venues v
  where public.is_platform_admin_user()
    or public.venue_advertising_manager(v.id, auth.uid());
$$;
revoke all on function public.list_venue_portal_venues() from public, anon;
grant execute on function public.list_venue_portal_venues() to authenticated;

create function public.update_venue_portal_profile(
  p_venue_id uuid, p_name text, p_contact_email text, p_region text
)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_venue_id is null or not public.venue_advertising_manager(p_venue_id, auth.uid()) then
    raise exception 'An active authorized Venue Manager is required.';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 100
      or (p_contact_email is not null and (
        length(btrim(p_contact_email)) > 254 or
        (btrim(p_contact_email) <> '' and btrim(p_contact_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
      ))
      or (p_region is not null and length(btrim(p_region)) > 100) then
    raise exception 'Invalid venue profile details.';
  end if;
  update public.venues set
    name = btrim(p_name),
    contact_email = nullif(btrim(coalesce(p_contact_email, '')), ''),
    region = nullif(btrim(coalesce(p_region, '')), ''),
    updated_at = now()
  where id = p_venue_id;
  if not found then raise exception 'Venue not found.'; end if;
end;
$$;
revoke all on function public.update_venue_portal_profile(uuid, text, text, text) from public, anon;
grant execute on function public.update_venue_portal_profile(uuid, text, text, text) to authenticated;

create function public.list_venue_portal_events(p_venue_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare result jsonb;
begin
  if p_venue_id is null or
      (not public.is_platform_admin_user() and not public.venue_advertising_manager(p_venue_id, auth.uid())) then
    raise exception 'Venue event history access denied.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', event.id,
    'name', event.name,
    'event_type', event.event_type,
    'status', event.status,
    'event_date', event.event_date,
    'updated_at', event.updated_at,
    'can_manage', event.manager_id = auth.uid()
  ) order by event.updated_at desc nulls last, event.id), '[]'::jsonb)
  into result
  from (
    select e.tournament_id as id,
      coalesce(
        nullif(snapshot.data #>> '{standaloneDetails,title}', ''),
        nullif(snapshot.data->>'name', ''),
        'Untitled event'
      ) as name,
      case
        when coalesce(snapshot.data->>'eventType', to_jsonb(t)->>'event_type') = 'STANDALONE_MATCH'
          then 'STANDALONE_MATCH'
        else 'TOURNAMENT'
      end as event_type,
      coalesce(snapshot.data->>'status', to_jsonb(t)->>'status', 'UNKNOWN') as status,
      coalesce(snapshot.data->>'date', snapshot.data #>> '{standaloneDetails,scheduledStart}') as event_date,
      nullif(to_jsonb(t)->>'updated_at', '') as updated_at,
      e.manager_id
    from public.venue_advertising_events e
    join public.tournaments t
      on to_jsonb(t)->>'id' = e.tournament_id
      and to_jsonb(t)->>'owner_id' = e.manager_id::text
    cross join lateral (select to_jsonb(t)->'sync_snapshot' as data) snapshot
    where e.venue_id = p_venue_id
      and snapshot.data is not null
      and snapshot.data <> 'null'::jsonb
      and to_jsonb(t)->>'sync_deleted_at' is null
      and coalesce(to_jsonb(t)->>'is_template', 'false') <> 'true'
  ) event;
  return result;
end;
$$;
revoke all on function public.list_venue_portal_events(uuid) from public, anon;
grant execute on function public.list_venue_portal_events(uuid) to authenticated;

commit;
