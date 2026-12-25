begin;

-- This table is managed only through privileged database access, not an API.
create table public.platform_admin_assignments (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admin_assignments enable row level security;
revoke all on public.platform_admin_assignments from public, anon, authenticated, service_role;

-- Preserve only accounts that satisfied the previous production authorization.
insert into public.platform_admin_assignments (user_id)
select p.id
from public.profiles p
join auth.users u on u.id = p.id and lower(u.email) = lower(p.email)
join public.platform_admin_config c on lower(c.admin_email) = lower(p.email) and c.is_active
where lower(p.email) = 'info@promethean-games.com'
  and p.role = 'PLATFORM_ADMIN' and p.status = 'ACTIVE' and p.verified
  and u.email_confirmed_at is not null
on conflict do nothing;

create function public.is_platform_admin_subject(p_user_id uuid)
returns boolean language sql stable security definer
set search_path = public, auth, pg_temp as $$
  select exists (
    select 1 from public.platform_admin_assignments a
    join public.profiles p on p.id = a.user_id
    join auth.users u on u.id = p.id and lower(u.email) = lower(p.email)
    join public.platform_admin_config c on lower(c.admin_email) = lower(p.email) and c.is_active
    where a.user_id = p_user_id and p.role = 'PLATFORM_ADMIN'
      and p.status = 'ACTIVE' and p.verified and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
  );
$$;
revoke all on function public.is_platform_admin_subject(uuid) from public, anon, authenticated, service_role;

create or replace function public.is_platform_admin_user()
returns boolean language sql stable security definer
set search_path = public, auth, pg_temp as $$
  select public.is_platform_admin_subject(auth.uid());
$$;
revoke all on function public.is_platform_admin_user() from public, anon;
grant execute on function public.is_platform_admin_user() to authenticated;

create or replace function public.enforce_platform_admin_email()
returns trigger language plpgsql security definer
set search_path = public, auth, pg_temp as $$
begin
  if new.role = 'PLATFORM_ADMIN' and not exists (
    select 1 from public.platform_admin_assignments a
    join auth.users u on u.id = a.user_id
    join public.platform_admin_config c on lower(c.admin_email) = lower(new.email) and c.is_active
    where a.user_id = new.id and lower(u.email) = lower(new.email)
      and u.email_confirmed_at is not null
  ) then
    raise exception 'A confirmed Auth account and trusted platform administrator assignment are required.';
  end if;
  return new;
end;
$$;

-- Update the two existing public projections without changing their output or
-- other privacy predicates. Abort if their expected historical bodies differ.
do $migration$
declare
  signature regprocedure;
  definition text;
  old_check text := $old$(p.role = 'PLATFORM_ADMIN' and p.verified and lower(p.email) = 'info@promethean-games.com'
        and lower(u.email) = lower(p.email) and u.email_confirmed_at is not null
        and exists (select 1 from public.platform_admin_config pac
          where pac.is_active and lower(pac.admin_email) = lower(p.email)))$old$;
begin
  foreach signature in array array[
    'public.get_tdtv_event_schedule()'::regprocedure,
    'public.get_public_tdtv_event(text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(signature);
    if strpos(definition, old_check) = 0 then
      raise exception 'Unexpected public event projection definition: %', signature;
    end if;
    execute replace(definition, old_check, 'public.is_platform_admin_subject(s.owner_id)');
  end loop;
end;
$migration$;

commit;
