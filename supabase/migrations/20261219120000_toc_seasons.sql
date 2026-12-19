begin;

create table public.toc_seasons (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  name text not null check (length(btrim(name)) between 1 and 120),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  appearances_required integer not null check (appearances_required between 1 and 10000),
  podiums_required integer not null check (podiums_required between 1 and 10000),
  podium_cutoff integer not null check (podium_cutoff between 1 and 128),
  qualification_rule text not null check (qualification_rule in ('BOTH', 'EITHER')),
  revision bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function public.bump_toc_season_revision()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end;
$$;

create trigger bump_toc_season_revision before update on public.toc_seasons
  for each row execute function public.bump_toc_season_revision();

alter table public.toc_seasons enable row level security;
revoke all on public.toc_seasons from public, anon, authenticated;
grant select, insert, update on public.toc_seasons to authenticated;

create policy "directors_read_own_toc_seasons" on public.toc_seasons
  for select to authenticated using (owner_id = auth.uid());
create policy "directors_create_own_toc_seasons" on public.toc_seasons
  for insert to authenticated with check (
    owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic')
  );
create policy "directors_update_own_toc_seasons" on public.toc_seasons
  for update to authenticated using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and public.director_server_entitled(auth.uid(), 'tournament.basic'));

commit;
