begin;

-- Existing unvalidated files must not be made public as validated assets.
do $$
begin
  if exists (select 1 from public.venue_advertising_branding where logo_path is not null)
    or exists (select 1 from public.venue_advertising_placements where desktop_path is not null or mobile_path is not null)
    or exists (select 1 from storage.objects where bucket_id = 'venue-advertising') then
    raise exception 'Existing venue advertising assets require validation before this migration.';
  end if;
end;
$$;

drop policy if exists venue_manager_uploads_advertising_assets on storage.objects;
drop policy if exists public_reads_venue_advertising_assets on storage.objects;
update storage.buckets set public = false where id = 'venue-advertising';

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('venue-advertising-validated', 'venue-advertising-validated', true, 2097152, array['image/png']);

create policy public_reads_validated_venue_assets on storage.objects for select to anon, authenticated
  using (bucket_id = 'venue-advertising-validated');

create table public.venue_advertising_validated_assets (
  path text primary key,
  venue_id uuid not null references public.venues(id) on delete restrict,
  purpose text not null check (purpose in ('LOGO', 'TDTV-03', 'TDTV-05', 'TDTV-06', 'TDTV-08')),
  variant text not null check (variant in ('logo', 'desktop', 'mobile')),
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  check (path ~ ('^' || venue_id::text || '/[0-9a-f-]{36}\.png$')),
  check ((purpose = 'LOGO') = (variant = 'logo'))
);
alter table public.venue_advertising_validated_assets enable row level security;
revoke all on public.venue_advertising_validated_assets from public, anon, authenticated;
grant select, insert on public.venue_advertising_validated_assets to service_role;

create function public.check_validated_venue_advertising_assets()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_table_name = 'venue_advertising_branding' then
    if new.logo_path is not null and not exists (
      select 1 from public.venue_advertising_validated_assets a where a.path = new.logo_path
        and a.venue_id = new.venue_id and a.purpose = 'LOGO' and a.variant = 'logo'
    ) then raise exception 'A validated venue logo is required.'; end if;
  else
    if new.desktop_path is not null and not exists (
      select 1 from public.venue_advertising_validated_assets a where a.path = new.desktop_path
        and a.venue_id = new.venue_id and a.purpose = new.placement_id and a.variant = 'desktop'
    ) then raise exception 'A validated desktop creative is required.'; end if;
    if new.mobile_path is not null and not exists (
      select 1 from public.venue_advertising_validated_assets a where a.path = new.mobile_path
        and a.venue_id = new.venue_id and a.purpose = new.placement_id and a.variant = 'mobile'
    ) then raise exception 'A validated mobile creative is required.'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.check_validated_venue_advertising_assets() from public, anon, authenticated;
create trigger validate_venue_branding_assets before insert or update on public.venue_advertising_branding
  for each row execute function public.check_validated_venue_advertising_assets();
create trigger validate_venue_placement_assets before insert or update on public.venue_advertising_placements
  for each row execute function public.check_validated_venue_advertising_assets();

commit;
