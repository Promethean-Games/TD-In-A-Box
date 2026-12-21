begin;

create table public.tdtv_lobby_config (
  id boolean primary key default true check (id),
  slides jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

insert into public.tdtv_lobby_config (id, slides) values (true, '[
  {"id":"welcome","title":"Welcome to TDTV Channel 00","body":"This is the always-on lobby loop for tutorials and network announcements."},
  {"id":"tutorial","title":"Quick tutorial","body":"Use the TDTV broadcast hub: pair camera, arm overlay, then go live to your assigned TDTV channel."},
  {"id":"venues","title":"Venue spotlight","body":"New venues are joining TDTV weekly. Apply to get your room featured."}
]'::jsonb);

alter table public.tdtv_lobby_config enable row level security;
revoke all on public.tdtv_lobby_config from public, anon, authenticated;
grant select on public.tdtv_lobby_config to anon, authenticated;
create policy "public_reads_tdtv_lobby_config" on public.tdtv_lobby_config
  for select to anon, authenticated using (true);

create function public.admin_save_tdtv_lobby(p_slides jsonb, p_expected_updated_at timestamptz)
returns timestamptz language plpgsql security definer set search_path = public, pg_temp as $$
declare
  slide jsonb;
  saved_at timestamptz;
begin
  if auth.uid() is null or not public.is_platform_admin_user() then
    raise exception 'An active platform administrator is required.';
  end if;
  if jsonb_typeof(p_slides) is distinct from 'array' then
    raise exception 'Lobby slides must be an array.';
  end if;
  if jsonb_array_length(p_slides) not between 1 and 10 then
    raise exception 'Provide between 1 and 10 lobby slides.';
  end if;
  for slide in select value from jsonb_array_elements(p_slides) loop
    if jsonb_typeof(slide) is distinct from 'object'
      or jsonb_typeof(slide->'id') is distinct from 'string'
      or jsonb_typeof(slide->'title') is distinct from 'string'
      or jsonb_typeof(slide->'body') is distinct from 'string'
      or length(btrim(slide->>'id')) not between 1 and 64
      or length(btrim(slide->>'title')) not between 1 and 100
      or length(btrim(slide->>'body')) not between 1 and 500 then
      raise exception 'Each lobby slide requires an ID, title and message within the allowed lengths.';
    end if;
  end loop;
  if (select count(distinct value->>'id') from jsonb_array_elements(p_slides)) <> jsonb_array_length(p_slides) then
    raise exception 'Lobby slide IDs must be unique.';
  end if;
  update public.tdtv_lobby_config set slides = p_slides, updated_at = clock_timestamp(), updated_by = auth.uid()
    where id and updated_at = p_expected_updated_at returning updated_at into saved_at;
  if saved_at is null then raise exception 'Lobby settings changed. Refresh before saving.'; end if;
  return saved_at;
end;
$$;
revoke all on function public.admin_save_tdtv_lobby(jsonb, timestamptz) from public, anon;
grant execute on function public.admin_save_tdtv_lobby(jsonb, timestamptz) to authenticated;

create function public.end_completed_tournament_broadcast()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status::text = 'COMPLETED' then
    update public.tdtv_broadcasts
      set status = 'ENDED', ended_at = coalesce(ended_at, now()), updated_at = clock_timestamp()
      where owner_id = new.owner_id and tournament_id = new.id::text
        and status not in ('ENDED', 'CANCELLED');
  end if;
  return new;
end;
$$;
revoke all on function public.end_completed_tournament_broadcast() from public, anon, authenticated;
create trigger end_completed_tournament_broadcast
  after insert or update of status on public.tournaments
  for each row execute function public.end_completed_tournament_broadcast();

create function public.reject_completed_tournament_broadcast()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status not in ('ENDED', 'CANCELLED') and exists (
    select 1 from public.tournaments t
    where t.owner_id = new.owner_id and t.id::text = new.tournament_id and t.status::text = 'COMPLETED'
  ) then
    raise exception 'A completed tournament cannot be published to TDTV.';
  end if;
  return new;
end;
$$;
revoke all on function public.reject_completed_tournament_broadcast() from public, anon, authenticated;
create trigger reject_completed_tournament_broadcast
  before insert or update on public.tdtv_broadcasts
  for each row execute function public.reject_completed_tournament_broadcast();

update public.tdtv_broadcasts b
  set status = 'ENDED', ended_at = coalesce(b.ended_at, now()), updated_at = clock_timestamp()
  from public.tournaments t
  where b.owner_id = t.owner_id and b.tournament_id = t.id::text
    and t.status::text = 'COMPLETED' and b.status not in ('ENDED', 'CANCELLED');

commit;
