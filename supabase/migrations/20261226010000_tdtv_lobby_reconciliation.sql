begin;

set local search_path = pg_catalog, public;

create table if not exists public.tdtv_lobby_config (
  id boolean primary key default true check (id),
  slides jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

lock table public.tdtv_lobby_config in access exclusive mode;

do $verify_table$
declare
  table_oid oid := 'public.tdtv_lobby_config'::regclass;
  actual_columns jsonb;
  actual_constraints text[];
begin
  if not exists (
    select 1 from pg_class where oid = table_oid and relkind = 'r'
      and not relforcerowsecurity and not relispartition
  ) or exists (
    select 1 from pg_inherits where inhrelid = table_oid or inhparent = table_oid
  ) then
    raise exception 'Incompatible TDTV lobby relation';
  end if;

  select jsonb_agg(jsonb_build_array(a.attname, format_type(a.atttypid, a.atttypmod),
    a.attnotnull, pg_get_expr(d.adbin, d.adrelid), a.attidentity, a.attgenerated)
    order by a.attnum)
  into actual_columns
  from pg_attribute a
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = table_oid and a.attnum > 0 and not a.attisdropped;
  if actual_columns is distinct from '[
    ["id","boolean",true,"true","",""],
    ["slides","jsonb",true,null,"",""],
    ["updated_at","timestamp with time zone",true,"now()","",""],
    ["updated_by","uuid",false,null,"",""]
  ]'::jsonb then
    raise exception 'Incompatible TDTV lobby columns or defaults: %', actual_columns;
  end if;

  select array_agg(pg_get_constraintdef(oid) order by pg_get_constraintdef(oid))
    into actual_constraints from pg_constraint where conrelid = table_oid;
  if actual_constraints is distinct from array[
    'CHECK (id)',
    'FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL',
    'PRIMARY KEY (id)'
  ]::text[] or exists (
    select 1 from pg_constraint where conrelid = table_oid
      and (not convalidated or condeferrable or condeferred)
  ) or (select count(*) from pg_index where indrelid = table_oid) <> 1
    or exists (select 1 from pg_trigger where tgrelid = table_oid and not tgisinternal)
    or exists (select 1 from pg_rewrite where ev_class = table_oid)
    or exists (select 1 from pg_attribute where attrelid = table_oid and attacl is not null)
  then
    raise exception 'Incompatible TDTV lobby constraints, indexes, triggers, rules, or column grants';
  end if;
end;
$verify_table$;

do $verify_policy$
declare
  table_oid oid := 'public.tdtv_lobby_config'::regclass;
  policy_oid oid;
begin
  select oid into policy_oid from pg_policy
    where polrelid = table_oid and polname = 'public_reads_tdtv_lobby_config';
  if exists (select 1 from pg_policy where polrelid = table_oid and oid is distinct from policy_oid) then
    raise exception 'Unexpected TDTV lobby policy';
  end if;
  if policy_oid is null then
    create policy "public_reads_tdtv_lobby_config" on public.tdtv_lobby_config
      for select to anon, authenticated using (true);
  elsif not exists (
    select 1 from pg_policy where oid = policy_oid and polcmd = 'r' and polpermissive
      and polwithcheck is null and pg_get_expr(polqual, polrelid) = 'true'
      and cardinality(polroles) = 2
      and polroles @> array['anon'::regrole::oid, 'authenticated'::regrole::oid]
  ) then
    raise exception 'Incompatible TDTV lobby read policy';
  end if;
end;
$verify_policy$;

alter table public.tdtv_lobby_config enable row level security;
revoke all on public.tdtv_lobby_config from public, anon, authenticated;
grant select on public.tdtv_lobby_config to anon, authenticated;

insert into public.tdtv_lobby_config (id, slides) values (true, '[
  {"id":"welcome","title":"Welcome to TDTV Channel 00","body":"This is the always-on lobby loop for tutorials and network announcements."},
  {"id":"tutorial","title":"Quick tutorial","body":"Use the TDTV broadcast hub: pair camera, arm overlay, then go live to your assigned TDTV channel."},
  {"id":"venues","title":"Venue spotlight","body":"New venues are joining TDTV weekly. Apply to get your room featured."}
]'::jsonb) on conflict (id) do nothing;

do $reconcile_function$
declare
  expected_body text := $body$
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
$body$;
  function_oid oid := to_regprocedure('public.admin_save_tdtv_lobby(jsonb,timestamp with time zone)');
begin
  if not exists (select 1 from pg_proc where oid = to_regprocedure('auth.uid()')
      and prokind = 'f' and prorettype = 'uuid'::regtype and not proretset)
    or not exists (select 1 from pg_proc where oid = to_regprocedure('public.is_platform_admin_user()')
      and prokind = 'f' and prorettype = 'boolean'::regtype and not proretset) then
    raise exception 'TDTV lobby requires auth.uid() and public.is_platform_admin_user() with compatible return types';
  end if;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_save_tdtv_lobby'
      and p.oid is distinct from function_oid
  ) then
    raise exception 'Unexpected TDTV lobby save function overload';
  end if;
  if function_oid is null then
    execute format(
      'create function public.admin_save_tdtv_lobby(p_slides jsonb, p_expected_updated_at timestamptz)
       returns timestamptz language plpgsql security definer set search_path = public, pg_temp as %L',
      expected_body
    );
    function_oid := 'public.admin_save_tdtv_lobby(jsonb,timestamp with time zone)'::regprocedure;
  end if;
  if not exists (
    select 1 from pg_proc p
    join pg_language l on l.oid = p.prolang
    join pg_class c on c.oid = 'public.tdtv_lobby_config'::regclass
    where p.oid = function_oid and p.prokind = 'f' and l.lanname = 'plpgsql'
      and p.prorettype = 'timestamptz'::regtype and not p.proretset
      and p.prosecdef and p.provolatile = 'v' and not p.proisstrict
      and p.pronargdefaults = 0 and p.proargnames = array['p_slides', 'p_expected_updated_at']
      and p.proconfig = array['search_path=public, pg_temp']
      and p.proowner = c.relowner
      and replace(p.prosrc, E'\r\n', E'\n') = replace(expected_body, E'\r\n', E'\n')
  ) then
    raise exception 'Incompatible TDTV lobby save function or owner';
  end if;
end;
$reconcile_function$;

revoke all on function public.admin_save_tdtv_lobby(jsonb, timestamptz) from public, anon;
grant execute on function public.admin_save_tdtv_lobby(jsonb, timestamptz) to authenticated;

notify pgrst, 'reload schema';

commit;
