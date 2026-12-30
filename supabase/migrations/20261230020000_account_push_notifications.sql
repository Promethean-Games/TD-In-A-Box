-- Account and device based notifications. The credential-based Web Push tables remain for
-- previously issued personal links.
begin;

create table public.account_push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null,
  expired_at timestamptz,
  updated_at timestamptz not null default now()
);
create index account_push_subscriptions_user_idx on public.account_push_subscriptions(user_id);

create table public.participant_notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  choice text not null check (choice in ('ENABLED', 'DECLINED')),
  updated_at timestamptz not null default now()
);

create table public.participant_notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tournament_id text not null,
  player_id text not null,
  kind text not null check (kind in ('registration_confirmed', 'waitlist_promoted', 'tournament_starting',
    'on_deck', 'table_assigned', 'table_reassigned', 'final_call', 'announcement', 'eliminated',
    'tournament_completed', 'test')),
  match_id text,
  table_number text,
  title text not null,
  body text not null,
  dedupe_key text unique,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index participant_notifications_user_idx on public.participant_notifications(user_id, created_at desc);
create index participant_notifications_player_idx on public.participant_notifications(tournament_id, player_id, id desc);

create table public.participant_push_deliveries (
  id bigint generated always as identity primary key,
  notification_id bigint not null references public.participant_notifications(id) on delete cascade,
  subscription_id bigint not null references public.account_push_subscriptions(id) on delete cascade,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  leased_until timestamptz,
  finished_at timestamptz,
  outcome text,
  unique (notification_id, subscription_id)
);
create index participant_push_deliveries_pending_idx on public.participant_push_deliveries(id) where finished_at is null;

create table public.participant_acknowledgments (
  tournament_id text not null,
  player_id text not null,
  match_id text not null,
  table_number text not null,
  acknowledged_at timestamptz not null default now(),
  primary key (tournament_id, player_id, match_id, table_number)
);

-- tournament_id takes the installed type of tournaments.id (text in upgraded projects, uuid in new ones).
do $$
declare id_type text; item text;
begin
  select format_type(a.atttypid, a.atttypmod) into id_type from pg_attribute a
    where a.attrelid = 'public.tournaments'::regclass and a.attname = 'id' and not a.attisdropped;
  foreach item in array array['participant_notifications', 'participant_acknowledgments'] loop
    execute format('alter table public.%I alter column tournament_id type %s using tournament_id::%s, '
      || 'add foreign key (tournament_id) references public.tournaments(id) on delete cascade', item, id_type, id_type);
  end loop;
end;
$$;

alter table public.account_push_subscriptions enable row level security;
alter table public.participant_notification_preferences enable row level security;
alter table public.participant_notifications enable row level security;
alter table public.participant_push_deliveries enable row level security;
alter table public.participant_acknowledgments enable row level security;
revoke all on public.account_push_subscriptions, public.participant_notification_preferences,
  public.participant_notifications, public.participant_push_deliveries, public.participant_acknowledgments
  from public, anon, authenticated;

create function public.queue_participant_delivery(p_notification_id bigint)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.participant_push_deliveries(notification_id, subscription_id)
  select n.id, s.id from public.participant_notifications n
  join public.account_push_subscriptions s on s.user_id = n.user_id and s.expired_at is null
  where n.id = p_notification_id
    and not exists (select 1 from public.participant_notification_preferences p
      where p.user_id = n.user_id and p.choice = 'DECLINED')
    -- A device already enrolled with a personal link receives assignments from that channel only.
    and not (n.kind in ('table_assigned', 'table_reassigned') and exists (
      select 1 from public.tournament_push_subscriptions ps
      join public.tournament_notification_credentials c using (credential_hash)
      where ps.endpoint = s.endpoint and c.tournament_id = n.tournament_id::text
        and c.player_id = n.player_id and c.revoked_at is null and c.expires_at > now()))
  on conflict do nothing
$$;

create function public.notify_participant(p_tournament_id public.tournaments.id%type, p_player_id text, p_kind text, p_title text,
  p_body text, p_match_id text default null, p_table text default null, p_dedupe text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare new_id bigint;
begin
  insert into public.participant_notifications(user_id, tournament_id, player_id, kind, match_id, table_number,
    title, body, dedupe_key, expires_at)
  select r.user_id, r.tournament_id, r.player_id, p_kind, p_match_id, p_table, left(p_title, 100), left(p_body, 240),
    p_dedupe, now() + case when p_kind in ('on_deck', 'table_assigned', 'table_reassigned', 'final_call')
      then interval '15 minutes' else interval '1 day' end
  from public.tournament_registrations r
  where r.tournament_id = p_tournament_id and r.player_id = p_player_id and r.status = 'CONFIRMED'
    and r.user_id is not null
  on conflict (dedupe_key) do nothing
  returning id into new_id;
  if new_id is not null then perform public.queue_participant_delivery(new_id); end if;
end;
$$;
revoke all on function public.queue_participant_delivery(bigint),
  public.notify_participant(public.tournaments.id%type, text, text, text, text, text, text, text) from public, anon, authenticated;

create function public.notify_registration_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare tournament_name text;
begin
  if new.status <> 'CONFIRMED' or new.user_id is null
    or (tg_op = 'UPDATE' and old.status = 'CONFIRMED' and old.user_id is not distinct from new.user_id) then
    return new;
  end if;
  select coalesce(sync_snapshot->>'name', to_jsonb(tournaments)->>'name') into tournament_name from public.tournaments where id = new.tournament_id;
  perform public.notify_participant(new.tournament_id, new.player_id,
    case when tg_op = 'UPDATE' and old.status = 'WAITLISTED' then 'waitlist_promoted' else 'registration_confirmed' end,
    case when tg_op = 'UPDATE' and old.status = 'WAITLISTED' then 'You are off the waitlist' else 'You are registered' end,
    'Your spot in ' || coalesce(tournament_name, 'the tournament') || ' is confirmed.');
  return new;
end;
$$;
revoke all on function public.notify_registration_change() from public, anon, authenticated;
create trigger notify_registration_change after insert or update of status, user_id on public.tournament_registrations
for each row execute function public.notify_registration_change();

create function public.notify_tournament_progress()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  snap jsonb := new.sync_snapshot;
  before jsonb := coalesce(old.sync_snapshot, '{}'::jsonb);
  title text := coalesce(new.sync_snapshot->>'name', 'Tournament');
  venue text := coalesce(nullif(new.sync_snapshot->>'venueName', ''), '');
  item record;
  person record;
begin
  if new.sync_deleted_at is not null or snap is null or jsonb_typeof(snap->'matches') <> 'array'
    or not exists (select 1 from public.tournament_registrations where tournament_id = new.id and user_id is not null)
    or exists (select 1 from public.tournament_listings where tournament_id = new.id and canceled_at is not null) then
    return new;
  end if;
  if snap->>'status' = 'COMPLETED' and before->>'status' is distinct from 'COMPLETED' then
    for person in select player_id from public.tournament_roster(snap) loop
      perform public.notify_participant(new.id, person.player_id, 'tournament_completed', title,
        'The tournament is complete. Open to see your results.', null, null,
        'completed:' || new.id || ':' || person.player_id);
    end loop;
    return new;
  end if;
  if snap->>'status' is distinct from 'ACTIVE' then return new; end if;
  if before->>'status' is distinct from 'ACTIVE' then
    for person in select player_id from public.tournament_roster(snap) loop
      perform public.notify_participant(new.id, person.player_id, 'tournament_starting', title,
        'The tournament is starting. Stay close for your first match.', null, null,
        'starting:' || new.id || ':' || person.player_id);
    end loop;
  end if;

  for person in
    select p->>'id' player_id from jsonb_array_elements(snap->'players') p
    where p->>'eliminated' = 'true' and exists (select 1 from jsonb_array_elements(
      case when jsonb_typeof(before->'players') = 'array' then before->'players' else '[]'::jsonb end) o
      where o->>'id' = p->>'id' and o->>'eliminated' is distinct from 'true')
  loop
    perform public.notify_participant(new.id, person.player_id, 'eliminated', title,
      'You have been eliminated. Thanks for playing!', null, null, 'eliminated:' || new.id || ':' || person.player_id);
  end loop;

  -- New or moved table assignments.
  for item in
    select a.key table_number, m, (select o.key from jsonb_each_text(coalesce(before->'tableAssignments', '{}'::jsonb)) o
      where o.value = a.value limit 1) previous_table
    from jsonb_each_text(coalesce(snap->'tableAssignments', '{}'::jsonb)) a
    join lateral public.tournament_matches(snap) m on m->>'id' = a.value
    where m->>'state' in ('PENDING', 'READY', 'IN_PROGRESS') and jsonb_array_length(m->'entrants') = 2
      and (before->>'status' is distinct from 'ACTIVE'
        or before->'tableAssignments'->>a.key is distinct from a.value)
  loop
    for person in select e.value player_id, (select r.display_name from public.tournament_roster(snap) r
        where r.player_id <> e.value and item.m->'entrants' ? r.player_id limit 1) opponent
      from jsonb_array_elements_text(item.m->'entrants') e
    loop
      perform public.notify_participant(new.id, person.player_id,
        case when item.previous_table is null then 'table_assigned' else 'table_reassigned' end,
        case when item.previous_table is null then 'TDTV — You''re Up!' else 'TDTV — Table changed' end,
        concat_ws(' ', 'Table ' || item.table_number || coalesce(' against ' || person.opponent, '') || '.',
          'Race to ' || public.tournament_match_race(snap, item.m) || coalesce(' at ' || nullif(venue, ''), '') || '.'),
        item.m->>'id', item.table_number);
    end loop;
  end loop;

  -- The first ready match waiting for a table is on deck.
  if coalesce(snap->'tableAssignments', '{}'::jsonb) <> '{}'::jsonb then
    for item in
      select m from public.tournament_matches(snap) m
      where m->>'state' in ('PENDING', 'READY') and jsonb_array_length(m->'entrants') = 2
        and m->'entrants'->>0 is distinct from m->'entrants'->>1
        and not exists (select 1 from jsonb_each_text(snap->'tableAssignments') a where a.value = m->>'id')
        and not exists (select 1 from jsonb_array_elements_text(coalesce(m->'sourceDependencies', '[]'::jsonb)) d
          where not coalesce(m->'resolvedDependencies', '[]'::jsonb) ? d)
      order by (m->>'round')::numeric, (m->>'slot')::numeric limit 1
    loop
      for person in select e.value player_id from jsonb_array_elements_text(item.m->'entrants') e loop
        perform public.notify_participant(new.id, person.player_id, 'on_deck', 'You are on deck',
          'Your match is next. Stay close to the tables.', item.m->>'id', null,
          'ondeck:' || new.id || ':' || (item.m->>'id') || ':' || person.player_id);
      end loop;
    end loop;
  end if;
  return new;
-- Alerts are best effort: they must never block a director from saving the tournament.
exception when others then
  raise warning 'Tournament alerts skipped: %', sqlerrm;
  return new;
end;
$$;
revoke all on function public.notify_tournament_progress() from public, anon, authenticated;
create trigger notify_tournament_progress after update of sync_snapshot on public.tournaments
for each row execute function public.notify_tournament_progress();

create function public.participant_notification_is_current(p_id bigint)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.participant_notifications n
    join public.tournaments t on t.id = n.tournament_id
    join public.tournament_registrations r on r.tournament_id = n.tournament_id
      and r.player_id = n.player_id and r.user_id = n.user_id
    where n.id = p_id and n.expires_at > now() and t.sync_deleted_at is null
      and (n.kind = 'test' or r.status = 'CONFIRMED')
      and not exists (select 1 from public.tournament_listings l
        where l.tournament_id = n.tournament_id and l.canceled_at is not null)
      and case
        when n.kind in ('table_assigned', 'table_reassigned', 'final_call') then
          t.sync_snapshot->>'status' = 'ACTIVE'
          and t.sync_snapshot->'tableAssignments'->>n.table_number = n.match_id
          and exists (select 1 from public.tournament_matches(t.sync_snapshot) m
            where m->>'id' = n.match_id and m->>'state' in ('PENDING', 'READY', 'IN_PROGRESS')
              and m->'entrants' ? n.player_id)
        when n.kind = 'on_deck' then
          t.sync_snapshot->>'status' = 'ACTIVE'
          and exists (select 1 from public.tournament_matches(t.sync_snapshot) m
            where m->>'id' = n.match_id and m->>'state' in ('PENDING', 'READY') and m->'entrants' ? n.player_id)
          and not exists (select 1 from jsonb_each_text(coalesce(t.sync_snapshot->'tableAssignments', '{}'::jsonb)) a
            where a.value = n.match_id)
        else true end)
$$;

create function public.claim_participant_push_job()
returns table(id bigint, endpoint text, p256dh text, auth_secret text, title text, body text, path text, kind text)
language plpgsql security definer set search_path = public, pg_temp as $$
declare delivery public.participant_push_deliveries%rowtype;
begin
  loop
    select d.* into delivery from public.participant_push_deliveries d
      where d.finished_at is null and d.next_attempt_at <= now()
        and (d.leased_until is null or d.leased_until < now())
      order by d.id for update skip locked limit 1;
    if not found then return; end if;
    if delivery.attempts < 4 and public.participant_notification_is_current(delivery.notification_id)
      and exists (select 1 from public.participant_notifications n
        join public.account_push_subscriptions s on s.user_id = n.user_id
        where n.id = delivery.notification_id and s.id = delivery.subscription_id and s.expired_at is null
          and not exists (select 1 from public.participant_notification_preferences p
            where p.user_id = n.user_id and p.choice = 'DECLINED')) then
      exit;
    end if;
    update public.participant_push_deliveries d set finished_at = now(),
      outcome = case when delivery.attempts >= 4 then 'failed' else 'obsolete' end where d.id = delivery.id;
  end loop;
  update public.participant_push_deliveries d set leased_until = now() + interval '60 seconds',
    attempts = d.attempts + 1 where d.id = delivery.id;
  return query select delivery.id, s.endpoint, s.p256dh, s.auth_secret, n.title, n.body,
    '/join/' || l.join_code, n.kind
    from public.participant_notifications n
    join public.account_push_subscriptions s on s.id = delivery.subscription_id
    join public.tournament_listings l on l.tournament_id = n.tournament_id
    where n.id = delivery.notification_id;
end;
$$;

create function public.finish_participant_push_job(p_id bigint, p_result text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_result not in ('accepted', 'expired', 'retry', 'failed', 'obsolete') then raise exception 'Invalid result.'; end if;
  update public.participant_push_deliveries set
    finished_at = case when p_result = 'retry' and attempts < 4 then null else now() end,
    next_attempt_at = now() + make_interval(secs => 30 * power(2, least(attempts, 4))::integer),
    leased_until = null,
    outcome = case when p_result = 'retry' and attempts >= 4 then 'failed' else p_result end
    where id = p_id and finished_at is null;
  if p_result = 'expired' then
    update public.account_push_subscriptions set expired_at = now()
      where id = (select subscription_id from public.participant_push_deliveries where id = p_id);
  end if;
end;
$$;
revoke all on function public.participant_notification_is_current(bigint), public.claim_participant_push_job(),
  public.finish_participant_push_job(bigint, text) from public, anon, authenticated;
grant execute on function public.claim_participant_push_job(), public.finish_participant_push_job(bigint, text)
  to service_role;

create function public.save_account_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant();
begin
  if length(p_endpoint) > 2048 or p_endpoint !~ '^https://(fcm[.]googleapis[.]com/fcm/send/|updates[.]push[.]services[.]mozilla[.]com/wpush/|web[.]push[.]apple[.]com/)[A-Za-z0-9_~.:/%=-]+$'
    or p_p256dh !~ '^[A-Za-z0-9_-]{87}$' or p_auth !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'Unsupported push subscription.';
  end if;
  -- One owner per device: queued messages for a previous account are discarded with its row.
  delete from public.account_push_subscriptions where endpoint = p_endpoint and user_id <> caller;
  insert into public.account_push_subscriptions(user_id, endpoint, p256dh, auth_secret)
    values (caller, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth_secret = excluded.auth_secret,
    expired_at = null, updated_at = now();
  delete from public.account_push_subscriptions where user_id = caller and id not in (
    select id from public.account_push_subscriptions where user_id = caller order by updated_at desc, id desc limit 10);
  insert into public.participant_notification_preferences(user_id, choice) values (caller, 'ENABLED')
    on conflict (user_id) do update set choice = 'ENABLED', updated_at = now();
end;
$$;

-- Removes this device. Knowing the endpoint proves possession of the browser subscription.
create function public.release_push_endpoint(p_endpoint text)
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from public.account_push_subscriptions where endpoint = p_endpoint and user_id is distinct from auth.uid()
$$;

create function public.remove_account_push_subscription(p_endpoint text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.account_push_subscriptions where endpoint = p_endpoint and user_id = public.require_participant();
end;
$$;

create function public.set_notification_choice(p_choice text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant();
begin
  insert into public.participant_notification_preferences(user_id, choice) values (caller, p_choice)
    on conflict (user_id) do update set choice = excluded.choice, updated_at = now();
  if p_choice = 'DECLINED' then
    update public.participant_push_deliveries d set finished_at = now(), outcome = 'obsolete'
      from public.account_push_subscriptions s
      where s.id = d.subscription_id and s.user_id = caller and d.finished_at is null;
  end if;
end;
$$;

create function public.get_my_notification_settings(p_endpoint text default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant();
begin
  return jsonb_build_object(
    'choice', (select choice from public.participant_notification_preferences where user_id = caller),
    'devices', (select count(*) from public.account_push_subscriptions where user_id = caller and expired_at is null),
    'device', (select case when expired_at is null then 'active' else 'expired' end
      from public.account_push_subscriptions where user_id = caller and endpoint = p_endpoint));
end;
$$;

create function public.queue_my_push_test(p_code text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare caller uuid := public.require_participant(); entry public.tournament_registrations%rowtype; new_id bigint;
begin
  select * into entry from public.tournament_registrations
    where tournament_id = public.visible_tournament_id(p_code) and user_id = caller;
  if not found or not exists (select 1 from public.account_push_subscriptions
      where user_id = caller and expired_at is null) then
    raise exception 'Register and enable notifications before sending a test.';
  end if;
  if exists (select 1 from public.participant_notifications
      where user_id = caller and kind = 'test' and created_at > now() - interval '30 seconds') then
    raise exception 'Please wait before sending another test.';
  end if;
  insert into public.participant_notifications(user_id, tournament_id, player_id, kind, title, body, expires_at)
    values (caller, entry.tournament_id, entry.player_id, 'test', 'TDTV — Test notification',
      'Tournament notifications are enabled.', now() + interval '5 minutes') returning id into new_id;
  perform public.queue_participant_delivery(new_id);
end;
$$;

create function public.send_tournament_notification(p_tournament_id public.tournaments.id%type, p_kind text, p_player_id text default null,
  p_message text default null)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  snap jsonb;
  title text;
  item record;
  total integer := 0;
  stamp text := floor(extract(epoch from clock_timestamp()) / 60)::text;
begin
  perform public.require_tournament_director(p_tournament_id);
  select sync_snapshot, coalesce(sync_snapshot->>'name', to_jsonb(tournaments)->>'name', 'Tournament') into snap, title
    from public.tournaments where id = p_tournament_id;
  if exists (select 1 from public.tournament_listings where tournament_id = p_tournament_id and canceled_at is not null)
    or snap->>'status' = 'COMPLETED' and p_kind <> 'announcement' then
    raise exception 'This tournament is no longer active.';
  end if;
  if p_kind = 'announcement' then
    if length(btrim(coalesce(p_message, ''))) not between 1 and 200 then
      raise exception 'Enter an announcement of up to 200 characters.';
    end if;
  elsif p_kind <> 'final_call' or p_player_id is null then
    raise exception 'Choose an announcement or a final call.';
  end if;
  for item in
    select r.player_id, a.key table_number, a.value match_id
    from public.tournament_registrations r
    left join lateral (select a.key, a.value from jsonb_each_text(coalesce(snap->'tableAssignments', '{}'::jsonb)) a
      join lateral public.tournament_matches(snap) m on m->>'id' = a.value
      where m->'entrants' ? r.player_id and m->>'state' in ('PENDING', 'READY', 'IN_PROGRESS') limit 1) a on true
    where r.tournament_id = p_tournament_id and r.status = 'CONFIRMED' and r.user_id is not null
      and (p_player_id is null or r.player_id = p_player_id)
  loop
    if p_kind = 'final_call' and item.match_id is null then
      raise exception 'Assign this player to a table before a final call.';
    end if;
    perform public.notify_participant(p_tournament_id, item.player_id, p_kind,
      case when p_kind = 'final_call' then 'Final call — Table ' || item.table_number else title end,
      case when p_kind = 'final_call' then 'Please report to your table now.' else btrim(p_message) end,
      case when p_kind = 'final_call' then item.match_id end,
      case when p_kind = 'final_call' then item.table_number end,
      p_kind || ':' || p_tournament_id || ':' || item.player_id || ':' || stamp || ':' || md5(coalesce(p_message, '')));
    total := total + 1;
  end loop;
  if total = 0 then raise exception 'No linked, confirmed players can receive this.'; end if;
  return total;
end;
$$;

create function public.acknowledge_table_assignment(p_code text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  caller uuid := public.require_participant();
  tid public.tournaments.id%type := public.visible_tournament_id(p_code);
  pid text;
  snap jsonb;
begin
  select player_id into pid from public.tournament_registrations
    where tournament_id = tid and user_id = caller and status = 'CONFIRMED';
  select sync_snapshot into snap from public.tournaments where id = tid and sync_deleted_at is null;
  insert into public.participant_acknowledgments(tournament_id, player_id, match_id, table_number)
  select tid, pid, a.value, a.key from jsonb_each_text(coalesce(snap->'tableAssignments', '{}'::jsonb)) a
    join lateral public.tournament_matches(snap) m on m->>'id' = a.value
    where pid is not null and snap->>'status' = 'ACTIVE' and m->'entrants' ? pid
      and m->>'state' in ('PENDING', 'READY', 'IN_PROGRESS')
    limit 1
  on conflict (tournament_id, player_id, match_id, table_number) do update set acknowledged_at = now();
  if not found then raise exception 'You do not have a current table assignment.'; end if;
end;
$$;

create function public.get_my_tournament(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  caller uuid := public.require_participant();
  tid public.tournaments.id%type := public.visible_tournament_id(p_code);
  entry public.tournament_registrations%rowtype;
  snap jsonb;
  current_match jsonb;
  current_table text;
begin
  if tid is null then return null; end if;
  select * into entry from public.tournament_registrations where tournament_id = tid and user_id = caller;
  select sync_snapshot into snap from public.tournaments where id = tid;
  if entry.status = 'CONFIRMED' then
    select m, a.key into current_match, current_table from public.tournament_matches(snap) m
      left join lateral (select key from jsonb_each_text(coalesce(snap->'tableAssignments', '{}'::jsonb))
        where value = m->>'id' limit 1) a on true
      where m->'entrants' ? entry.player_id and m->>'state' in ('PENDING', 'READY', 'IN_PROGRESS')
      order by (a.key is null), (m->>'round')::numeric, (m->>'slot')::numeric limit 1;
  end if;
  return jsonb_build_object(
    'linkRequest', (select status from public.tournament_account_link_requests
      where tournament_id = tid and user_id = caller order by created_at desc limit 1),
    'registration', case when entry.id is not null then jsonb_build_object('status', entry.status,
      'paymentStatus', entry.payment_status, 'name', entry.display_name, 'playerId', entry.player_id) end,
    'match', case when current_match is not null then jsonb_build_object(
      'table', current_table, 'round', current_match->'round', 'stage', current_match->>'stage',
      'state', current_match->>'state', 'score', current_match->'result'->>'score',
      'race', public.tournament_match_race(snap, current_match),
      'opponent', (select display_name from public.tournament_roster(snap)
        where player_id <> entry.player_id and current_match->'entrants' ? player_id limit 1),
      'acknowledged', exists (select 1 from public.participant_acknowledgments k where k.tournament_id = tid
        and k.player_id = entry.player_id and k.match_id = current_match->>'id' and k.table_number = current_table)) end,
    'record', case when entry.status = 'CONFIRMED' then (select jsonb_build_object(
      'wins', count(*) filter (where m->>'winnerId' = entry.player_id),
      'losses', count(*) filter (where m->>'winnerId' <> entry.player_id))
      from public.tournament_matches(snap) m where m->>'state' = 'COMPLETE' and m->'entrants' ? entry.player_id) end,
    'finish', (select position from jsonb_array_elements_text(case
        when jsonb_typeof(snap->'result'->'standings') = 'array' then snap->'result'->'standings' else '[]'::jsonb end)
        with ordinality s(id, position) where s.id = entry.player_id limit 1),
    'notifications', coalesce((select jsonb_agg(x.item) from (
      select jsonb_build_object('id', id, 'title', title, 'body', body, 'createdAt', created_at) item
      from public.participant_notifications where user_id = caller and tournament_id = tid
      order by id desc limit 10) x), '[]'::jsonb));
end;
$$;

create function public.list_tournament_registrations(p_tournament_id public.tournaments.id%type)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare snap jsonb;
begin
  perform public.require_tournament_director(p_tournament_id);
  select sync_snapshot into snap from public.tournaments where id = p_tournament_id;
  return jsonb_build_object(
    'capacity', public.tournament_capacity(p_tournament_id),
    'occupancy', public.tournament_occupancy(p_tournament_id),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
      'playerId', r.player_id, 'name', r.display_name, 'status', r.status, 'paymentStatus', r.payment_status,
      'linked', r.user_id is not null,
      'notifications', case
        when r.user_id is null then 'no_account'
        when p.choice = 'DECLINED' then 'declined'
        when exists (select 1 from public.account_push_subscriptions s
          where s.user_id = r.user_id and s.expired_at is null) then 'enabled'
        when exists (select 1 from public.account_push_subscriptions s where s.user_id = r.user_id) then 'expired'
        else 'not_set_up' end,
      'lastAlert', (select case
          when count(d.id) = 0 then 'in_app_only'
          when bool_or(d.outcome = 'accepted') then 'dispatched'
          when bool_or(d.finished_at is null) then 'queued'
          when bool_or(d.outcome in ('failed', 'expired')) then 'failed'
          else 'obsolete' end
        from public.participant_notifications n
        left join public.participant_push_deliveries d on d.notification_id = n.id
        where n.id = (select max(id) from public.participant_notifications
          where tournament_id = p_tournament_id and player_id = r.player_id and kind <> 'test')
        group by n.id),
      'acknowledged', exists (select 1 from public.participant_acknowledgments k
        where k.tournament_id = p_tournament_id and k.player_id = r.player_id
          and snap->'tableAssignments'->>k.table_number = k.match_id)
      ) order by r.created_at)
      from public.tournament_registrations r
      left join public.participant_notification_preferences p on p.user_id = r.user_id
      where r.tournament_id = p_tournament_id), '[]'::jsonb),
    'linkRequests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'claimedName', q.claimed_name,
      'accountName', coalesce(btrim(pp.first_name || ' ' || pp.last_name), p.name), 'email', p.email)
      order by q.created_at)
      from public.tournament_account_link_requests q
      join public.profiles p on p.id = q.user_id
      left join public.participant_profiles pp on pp.user_id = q.user_id
      where q.tournament_id = p_tournament_id and q.status = 'PENDING'), '[]'::jsonb));
end;
$$;

revoke all on function public.save_account_push_subscription(text, text, text), public.release_push_endpoint(text),
  public.remove_account_push_subscription(text), public.set_notification_choice(text),
  public.get_my_notification_settings(text), public.queue_my_push_test(text),
  public.send_tournament_notification(public.tournaments.id%type, text, text, text), public.acknowledge_table_assignment(text),
  public.get_my_tournament(text), public.list_tournament_registrations(public.tournaments.id%type)
  from public, anon, authenticated;
grant execute on function public.release_push_endpoint(text) to anon, authenticated;
grant execute on function public.save_account_push_subscription(text, text, text),
  public.remove_account_push_subscription(text), public.set_notification_choice(text),
  public.get_my_notification_settings(text), public.queue_my_push_test(text),
  public.send_tournament_notification(public.tournaments.id%type, text, text, text), public.acknowledge_table_assignment(text),
  public.get_my_tournament(text), public.list_tournament_registrations(public.tournaments.id%type)
  to authenticated;

commit;
