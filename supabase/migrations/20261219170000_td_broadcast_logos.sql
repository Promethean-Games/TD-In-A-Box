begin;

create function public.can_manage_td_broadcast_logos()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select public.director_server_entitled(auth.uid(), 'tournament.basic');
$$;
revoke all on function public.can_manage_td_broadcast_logos() from public, anon;
grant execute on function public.can_manage_td_broadcast_logos() to authenticated;

create table public.td_broadcast_logos (
  owner_id uuid not null references auth.users(id) on delete cascade,
  tournament_id text not null check (length(tournament_id) <= 100),
  top_center_path text,
  bottom_right_path text,
  primary key (owner_id, tournament_id),
  constraint td_logo_paths_owned check (
    (top_center_path is null or top_center_path ~ ('^' || owner_id::text || '/[0-9a-f-]{36}\.(png|webp)$'))
    and (bottom_right_path is null or bottom_right_path ~ ('^' || owner_id::text || '/[0-9a-f-]{36}\.(png|webp)$'))
  )
);

alter table public.td_broadcast_logos enable row level security;
revoke all on public.td_broadcast_logos from public, anon, authenticated;
grant select, insert, update on public.td_broadcast_logos to authenticated;

create policy td_reads_own_broadcast_logos on public.td_broadcast_logos
  for select to authenticated using (owner_id = auth.uid());
create policy td_inserts_own_broadcast_logos on public.td_broadcast_logos
  for insert to authenticated with check (
    owner_id = auth.uid() and public.can_manage_td_broadcast_logos()
  );
create policy td_updates_own_broadcast_logos on public.td_broadcast_logos
  for update to authenticated using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid() and public.can_manage_td_broadcast_logos()
  );

create function public.initialize_td_broadcast_logos(p_tournament_id text)
returns setof public.td_broadcast_logos
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or p_tournament_id is null or length(btrim(p_tournament_id)) not between 1 and 100 then
    raise exception 'A valid tournament and signed-in director are required.';
  end if;
  insert into public.td_broadcast_logos (owner_id, tournament_id, top_center_path, bottom_right_path)
  select auth.uid(), p_tournament_id, d.top_center_path, d.bottom_right_path
  from (select 1) seed
  left join public.td_broadcast_logos d on d.owner_id = auth.uid() and d.tournament_id = ''
  on conflict (owner_id, tournament_id) do nothing;
  return query select l.* from public.td_broadcast_logos l
    where l.owner_id = auth.uid() and l.tournament_id = p_tournament_id;
end;
$$;
revoke all on function public.initialize_td_broadcast_logos(text) from public, anon;
grant execute on function public.initialize_td_broadcast_logos(text) to authenticated;

create function public.get_tdtv_broadcast_logos(p_broadcast_id uuid)
returns table (top_center_path text, bottom_right_path text)
language sql stable security definer set search_path = public, pg_temp as $$
  select l.top_center_path, l.bottom_right_path
  from public.tdtv_broadcast_directory d
  join public.tdtv_broadcasts b on b.broadcast_id = d.broadcast_id
  join public.td_broadcast_logos l on l.owner_id = b.owner_id and l.tournament_id = b.tournament_id
  where d.broadcast_id = p_broadcast_id;
$$;
revoke all on function public.get_tdtv_broadcast_logos(uuid) from public;
grant execute on function public.get_tdtv_broadcast_logos(uuid) to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('td-broadcast-logos', 'td-broadcast-logos', true, 1048576, array['image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
create policy public_reads_td_logo_assets on storage.objects for select to anon, authenticated
  using (bucket_id = 'td-broadcast-logos');
create policy td_uploads_own_logo_assets on storage.objects for insert to authenticated
  with check (
    bucket_id = 'td-broadcast-logos' and (storage.foldername(name))[1] = auth.uid()::text
    and name ~ ('^' || auth.uid()::text || '/[0-9a-f-]{36}\.(png|webp)$')
    and public.can_manage_td_broadcast_logos()
  );

commit;
