begin;

create table if not exists public.platform_broadcast_overlays (
  placement_id text primary key check (placement_id in ('logo-left', 'logo-right')),
  placement_name text not null check (length(placement_name) between 1 and 80),
  position text not null check (position in ('top-left', 'top-right')),
  asset_path text check (
    asset_path is null
    or asset_path in ('images/tdtv-network-logo.png', 'images/promethean-games-logo.png')
    or asset_path ~ '^logos/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|webp)$'
  ),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint platform_broadcast_overlays_position_key unique (position)
);

alter table public.platform_broadcast_overlays enable row level security;
revoke all on public.platform_broadcast_overlays from public, anon, authenticated;
grant select on public.platform_broadcast_overlays to anon, authenticated;
grant insert, update on public.platform_broadcast_overlays to authenticated;

drop policy if exists "public_reads_platform_broadcast_overlays" on public.platform_broadcast_overlays;
create policy "public_reads_platform_broadcast_overlays"
  on public.platform_broadcast_overlays for select to anon, authenticated
  using (true);

drop policy if exists "platform_admin_inserts_broadcast_overlays" on public.platform_broadcast_overlays;
create policy "platform_admin_inserts_broadcast_overlays"
  on public.platform_broadcast_overlays for insert to authenticated
  with check (public.is_platform_admin_user() and updated_by = auth.uid());

drop policy if exists "platform_admin_updates_broadcast_overlays" on public.platform_broadcast_overlays;
create policy "platform_admin_updates_broadcast_overlays"
  on public.platform_broadcast_overlays for update to authenticated
  using (public.is_platform_admin_user())
  with check (public.is_platform_admin_user() and updated_by = auth.uid());

insert into public.platform_broadcast_overlays
  (placement_id, placement_name, position, asset_path, enabled)
values
  ('logo-left', 'TDTV Network', 'top-left', 'images/tdtv-network-logo.png', true),
  ('logo-right', 'Promethean Games', 'top-right', 'images/promethean-games-logo.png', true)
on conflict (placement_id) do nothing;

create or replace function public.audit_platform_broadcast_overlay_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  action_name text;
begin
  if tg_op = 'INSERT' then
    action_name := 'CREATE';
  elsif old.enabled is distinct from new.enabled then
    action_name := case when new.enabled then 'ENABLE' else 'DISABLE' end;
  elsif old.asset_path is distinct from new.asset_path then
    action_name := case
      when new.asset_path is null then 'REMOVE_LOGO'
      when old.asset_path is null then 'UPLOAD_LOGO'
      else 'REPLACE_LOGO'
    end;
  else
    action_name := 'UPDATE';
  end if;

  perform public.append_platform_admin_audit_event(
    'advertising',
    action_name,
    'broadcast_overlay',
    new.placement_id,
    'success',
    null,
    case when tg_op = 'INSERT' then '{}'::jsonb else jsonb_build_object(
      'position', old.position,
      'enabled', old.enabled,
      'has_logo', old.asset_path is not null
    ) end,
    jsonb_build_object(
      'position', new.position,
      'enabled', new.enabled,
      'has_logo', new.asset_path is not null
    )
  );
  return new;
end;
$$;
revoke all on function public.audit_platform_broadcast_overlay_change() from public, anon, authenticated;
drop trigger if exists audit_platform_broadcast_overlay_change on public.platform_broadcast_overlays;
create trigger audit_platform_broadcast_overlay_change
  after insert or update on public.platform_broadcast_overlays
  for each row execute function public.audit_platform_broadcast_overlay_change();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'platform-broadcast-overlays',
  'platform-broadcast-overlays',
  true,
  1048576,
  array['image/png', 'image/webp']
)
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "public_reads_platform_broadcast_overlay_assets" on storage.objects;
create policy "public_reads_platform_broadcast_overlay_assets"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'platform-broadcast-overlays');

drop policy if exists "platform_admin_uploads_broadcast_overlay_assets" on storage.objects;
create policy "platform_admin_uploads_broadcast_overlay_assets"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'platform-broadcast-overlays'
    and (storage.foldername(name))[1] = 'logos'
    and public.is_platform_admin_user()
  );

drop policy if exists "platform_admin_removes_broadcast_overlay_assets" on storage.objects;
create policy "platform_admin_removes_broadcast_overlay_assets"
  on storage.objects for delete to authenticated
  using (bucket_id = 'platform-broadcast-overlays' and public.is_platform_admin_user());

do $$
begin
  alter publication supabase_realtime add table public.platform_broadcast_overlays;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication is unavailable; enable Postgres Changes for platform_broadcast_overlays manually.';
end;
$$;

commit;
