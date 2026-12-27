begin;

create table public.tournament_push_subscriptions (
  credential_hash bytea primary key references public.tournament_notification_credentials(credential_hash) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth_secret text not null,
  updated_at timestamptz not null default now()
);
alter table public.tournament_push_subscriptions enable row level security;
revoke all on public.tournament_push_subscriptions from public, anon, authenticated;

create table public.tournament_push_queue (
  id bigint generated always as identity primary key,
  credential_hash bytea not null references public.tournament_notification_credentials(credential_hash) on delete cascade,
  kind text not null check (kind in ('assignment', 'test')),
  match_id text,
  table_number text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  leased_until timestamptz,
  finished_at timestamptz,
  outcome text
);
alter table public.tournament_push_queue enable row level security;
revoke all on public.tournament_push_queue from public, anon, authenticated;

create function public.revoke_tournament_push_subscription()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.revoked_at is not null then
    delete from public.tournament_push_subscriptions where credential_hash=new.credential_hash;
    update public.tournament_push_queue set finished_at=now(), outcome='obsolete'
      where credential_hash=new.credential_hash and finished_at is null;
  end if;
  return new;
end;
$$;
revoke all on function public.revoke_tournament_push_subscription() from public, anon, authenticated;
create trigger revoke_tournament_push_subscription after update of revoked_at on public.tournament_notification_credentials
for each row execute function public.revoke_tournament_push_subscription();

create function public.save_tournament_push_subscription(p_credential text, p_endpoint text, p_p256dh text, p_auth text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare h bytea;
begin
  perform public.get_tournament_notification_status(p_credential);
  if length(p_endpoint) > 2048 or p_endpoint !~ '^https://(fcm[.]googleapis[.]com/fcm/send/|updates[.]push[.]services[.]mozilla[.]com/wpush/|web[.]push[.]apple[.]com/)[A-Za-z0-9_~.:/%=-]+$'
    or p_p256dh !~ '^[A-Za-z0-9_-]{87}$' or p_auth !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'Unsupported push subscription.';
  end if;
  h := sha256(convert_to(p_credential, 'UTF8'));
  insert into public.tournament_push_subscriptions(credential_hash, endpoint, p256dh, auth_secret)
    values(h, p_endpoint, p_p256dh, p_auth)
  on conflict (credential_hash) do update set endpoint=excluded.endpoint, p256dh=excluded.p256dh,
    auth_secret=excluded.auth_secret, updated_at=now();
  return encode(h, 'hex');
end;
$$;
revoke all on function public.save_tournament_push_subscription(text,text,text,text) from public;
grant execute on function public.save_tournament_push_subscription(text,text,text,text) to anon, authenticated;

create function public.remove_tournament_push_subscription(p_credential text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.get_tournament_notification_status(p_credential);
  delete from public.tournament_push_subscriptions where credential_hash=sha256(convert_to(p_credential, 'UTF8'));
  update public.tournament_push_queue set finished_at=now(), outcome='obsolete'
    where credential_hash=sha256(convert_to(p_credential, 'UTF8')) and finished_at is null;
end;
$$;
revoke all on function public.remove_tournament_push_subscription(text) from public;
grant execute on function public.remove_tournament_push_subscription(text) to anon, authenticated;

create function public.queue_tournament_push_test(p_credential text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare h bytea;
begin
  perform public.get_tournament_notification_status(p_credential);
  h := sha256(convert_to(p_credential, 'UTF8'));
  if not exists (select 1 from public.tournament_push_subscriptions where credential_hash=h) then
    raise exception 'Enable notifications before sending a test.';
  end if;
  if exists (select 1 from public.tournament_push_queue where credential_hash=h and kind='test'
    and created_at > now() - interval '30 seconds') then
    raise exception 'Please wait before sending another test.';
  end if;
  insert into public.tournament_push_queue(credential_hash,kind) values(h,'test');
end;
$$;
revoke all on function public.queue_tournament_push_test(text) from public;
grant execute on function public.queue_tournament_push_test(text) to anon, authenticated;

create function public.queue_tournament_push_assignments()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.tournament_push_queue q set finished_at=now(), outcome='obsolete'
    from public.tournament_notification_credentials c
    where q.credential_hash=c.credential_hash and c.tournament_id=new.id::text
      and q.kind='assignment' and q.finished_at is null
      and (new.sync_deleted_at is not null or new.status::text <> 'ACTIVE'
        or new.sync_snapshot->>'status' <> 'ACTIVE'
        or new.sync_snapshot->'tableAssignments'->>q.table_number is distinct from q.match_id
        or not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(new.sync_snapshot->'matches')='array'
          then new.sync_snapshot->'matches' else '[]'::jsonb end) mm
          where mm->>'id'=q.match_id and mm->>'state' in ('PENDING','READY','IN_PROGRESS')
            and mm->'entrants' ? c.player_id));
  if new.sync_deleted_at is not null or new.status::text <> 'ACTIVE'
    or new.sync_snapshot->>'status' <> 'ACTIVE'
    or jsonb_typeof(new.sync_snapshot->'matches') <> 'array'
    or jsonb_typeof(new.sync_snapshot->'players') <> 'array'
    or jsonb_typeof(new.sync_snapshot->'tableAssignments') <> 'object' then return new; end if;
  insert into public.tournament_push_queue(credential_hash,kind,match_id,table_number)
  select c.credential_hash, 'assignment', m->>'id', a.key
  from public.tournament_notification_credentials c
  join public.tournament_push_subscriptions s using (credential_hash)
  cross join lateral jsonb_each_text(new.sync_snapshot->'tableAssignments') a
  cross join lateral jsonb_array_elements(new.sync_snapshot->'matches') m
  where c.tournament_id=new.id::text and c.revoked_at is null and c.expires_at > now()
    and m->>'id'=a.value and m->>'state' in ('PENDING','READY','IN_PROGRESS')
    and jsonb_typeof(m->'entrants')='array' and jsonb_array_length(m->'entrants')=2
    and m->'entrants'->>0 is distinct from m->'entrants'->>1 and m->'entrants' ? c.player_id
    and exists (select 1 from jsonb_array_elements(new.sync_snapshot->'players') p where p->>'id'=c.player_id)
    and (select count(*) from jsonb_each_text(new.sync_snapshot->'tableAssignments') x where x.value=m->>'id')=1
    and not exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(m->'sourceDependencies')='array'
      then m->'sourceDependencies' else '[]'::jsonb end) d where not
      (case when jsonb_typeof(m->'resolvedDependencies')='array' then m->'resolvedDependencies' else '[]'::jsonb end) ? d)
    and (select count(*) from jsonb_array_elements(new.sync_snapshot->'matches') mm
      where mm->>'state' in ('PENDING','READY','IN_PROGRESS') and jsonb_typeof(mm->'entrants')='array'
        and mm->'entrants' ? c.player_id and exists (
          select 1 from jsonb_each_text(new.sync_snapshot->'tableAssignments') aa where aa.value=mm->>'id'))=1
    and (old.status::text is distinct from 'ACTIVE' or old.sync_snapshot->>'status' is distinct from 'ACTIVE'
      or old.sync_snapshot->'tableAssignments'->>a.key is distinct from a.value
      or not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(old.sync_snapshot->'matches')='array'
        then old.sync_snapshot->'matches' else '[]'::jsonb end) om
        where om->>'id'=m->>'id' and om->>'state' in ('PENDING','READY','IN_PROGRESS')
          and jsonb_typeof(om->'entrants')='array' and jsonb_array_length(om->'entrants')=2
          and om->'entrants'->>0 is distinct from om->'entrants'->>1 and om->'entrants' ? c.player_id
          and not exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(om->'sourceDependencies')='array'
            then om->'sourceDependencies' else '[]'::jsonb end) d where not
            (case when jsonb_typeof(om->'resolvedDependencies')='array' then om->'resolvedDependencies' else '[]'::jsonb end) ? d)));
  return new;
end;
$$;
revoke all on function public.queue_tournament_push_assignments() from public, anon, authenticated;
create trigger queue_tournament_push_assignments after update of sync_snapshot on public.tournaments
for each row execute function public.queue_tournament_push_assignments();

create function public.claim_tournament_push_jobs()
returns table(id bigint, credential_id text, endpoint text, p256dh text, auth_secret text, kind text,
  match_id text, table_number text, tournament_name text, venue text, opponent text, race integer)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query
  with claimed as (
    update public.tournament_push_queue q set leased_until=now()+interval '60 seconds', attempts=q.attempts+1
    where q.id in (select j.id from public.tournament_push_queue j where j.finished_at is null
      and j.expires_at>now() and j.next_attempt_at<=now() and (j.leased_until is null or j.leased_until<now())
      and j.attempts<4 order by j.id for update skip locked limit 1)
    returning q.*
  )
  select q.id, encode(q.credential_hash,'hex'), s.endpoint, s.p256dh, s.auth_secret, q.kind,
    q.match_id, q.table_number, t.sync_snapshot->>'name', t.sync_snapshot->>'venueName',
    (select p->>'displayName' from jsonb_array_elements(t.sync_snapshot->'players') p
      where p->>'id' <> c.player_id and m.match->'entrants' ? (p->>'id') limit 1),
    case when
      (case when m.match->>'stage'='LOSERS' then
        case when t.sync_snapshot->>'format'='MODIFIED_ELIMINATION'
          and coalesce(m.match->>'round','') ~ '^[0-9]{1,4}$'
          and coalesce(t.sync_snapshot->>'raceShiftStartRound','') ~ '^[0-9]{1,4}$'
          and (m.match->>'round')::integer >= (t.sync_snapshot->>'raceShiftStartRound')::integer
          then t.sync_snapshot->>'losersRaceToAfterShift' else t.sync_snapshot->>'losersRaceTo' end
      else case when t.sync_snapshot->>'format'='MODIFIED_ELIMINATION'
          and coalesce(m.match->>'round','') ~ '^[0-9]{1,4}$'
          and coalesce(t.sync_snapshot->>'raceShiftStartRound','') ~ '^[0-9]{1,4}$'
          and (m.match->>'round')::integer >= (t.sync_snapshot->>'raceShiftStartRound')::integer
          then t.sync_snapshot->>'winnersRaceToAfterShift' else t.sync_snapshot->>'winnersRaceTo' end end)
      ~ '^(?:[1-9]|1[01])$'
    then (case when m.match->>'stage'='LOSERS' then
        case when t.sync_snapshot->>'format'='MODIFIED_ELIMINATION'
          and coalesce(m.match->>'round','') ~ '^[0-9]{1,4}$'
          and coalesce(t.sync_snapshot->>'raceShiftStartRound','') ~ '^[0-9]{1,4}$'
          and (m.match->>'round')::integer >= (t.sync_snapshot->>'raceShiftStartRound')::integer
          then t.sync_snapshot->>'losersRaceToAfterShift' else t.sync_snapshot->>'losersRaceTo' end
      else case when t.sync_snapshot->>'format'='MODIFIED_ELIMINATION'
          and coalesce(m.match->>'round','') ~ '^[0-9]{1,4}$'
          and coalesce(t.sync_snapshot->>'raceShiftStartRound','') ~ '^[0-9]{1,4}$'
          and (m.match->>'round')::integer >= (t.sync_snapshot->>'raceShiftStartRound')::integer
          then t.sync_snapshot->>'winnersRaceToAfterShift' else t.sync_snapshot->>'winnersRaceTo' end end)::integer end
  from claimed q
  join public.tournament_push_subscriptions s using (credential_hash)
  join public.tournament_notification_credentials c using (credential_hash)
  join public.tournaments t on t.id::text=c.tournament_id
  left join lateral (select x as match from jsonb_array_elements(
    case when jsonb_typeof(t.sync_snapshot->'matches')='array' then t.sync_snapshot->'matches' else '[]'::jsonb end) x
    where x->>'id'=q.match_id limit 1) m on true
  where c.revoked_at is null and c.expires_at>now() and t.sync_deleted_at is null
    and (q.kind='test' or (t.status::text='ACTIVE' and t.sync_snapshot->>'status'='ACTIVE'
      and t.sync_snapshot->'tableAssignments'->>q.table_number=q.match_id
      and m.match->>'state' in ('PENDING','READY','IN_PROGRESS') and m.match->'entrants' ? c.player_id));
end;
$$;
revoke all on function public.claim_tournament_push_jobs() from public, anon, authenticated;
grant execute on function public.claim_tournament_push_jobs() to service_role;

create function public.tournament_push_job_is_current(p_id bigint)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.tournament_push_queue q
    join public.tournament_push_subscriptions s using (credential_hash)
    join public.tournament_notification_credentials c using (credential_hash)
    join public.tournaments t on t.id::text=c.tournament_id
    where q.id=p_id and q.finished_at is null and q.expires_at>now() and q.leased_until>now()
      and c.revoked_at is null and c.expires_at>now() and t.sync_deleted_at is null
      and (q.kind='test' or (
        t.status::text='ACTIVE' and t.sync_snapshot->>'status'='ACTIVE'
        and t.sync_snapshot->'tableAssignments'->>q.table_number=q.match_id
        and (select count(*) from jsonb_each_text(case when jsonb_typeof(t.sync_snapshot->'tableAssignments')='object'
          then t.sync_snapshot->'tableAssignments' else '{}'::jsonb end) a where a.value=q.match_id)=1
        and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.sync_snapshot->'players')='array'
          then t.sync_snapshot->'players' else '[]'::jsonb end) p where p->>'id'=c.player_id)
        and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.sync_snapshot->'matches')='array'
          then t.sync_snapshot->'matches' else '[]'::jsonb end) m
          where m->>'id'=q.match_id and m->>'state' in ('PENDING','READY','IN_PROGRESS')
            and jsonb_typeof(m->'entrants')='array' and jsonb_array_length(m->'entrants')=2
            and m->'entrants'->>0 is distinct from m->'entrants'->>1 and m->'entrants' ? c.player_id
            and not exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(m->'sourceDependencies')='array'
              then m->'sourceDependencies' else '[]'::jsonb end) d where not
              (case when jsonb_typeof(m->'resolvedDependencies')='array' then m->'resolvedDependencies' else '[]'::jsonb end) ? d))
        and (select count(*) from jsonb_array_elements(case when jsonb_typeof(t.sync_snapshot->'matches')='array'
          then t.sync_snapshot->'matches' else '[]'::jsonb end) m
          where m->>'state' in ('PENDING','READY','IN_PROGRESS') and jsonb_typeof(m->'entrants')='array'
            and m->'entrants' ? c.player_id and exists (
              select 1 from jsonb_each_text(case when jsonb_typeof(t.sync_snapshot->'tableAssignments')='object'
                then t.sync_snapshot->'tableAssignments' else '{}'::jsonb end) aa where aa.value=m->>'id'))=1
      ))
  );
$$;
revoke all on function public.tournament_push_job_is_current(bigint) from public, anon, authenticated;
grant execute on function public.tournament_push_job_is_current(bigint) to service_role;

create function public.finish_tournament_push_job(p_id bigint, p_result text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_result not in ('accepted','expired','retry','failed','obsolete') then raise exception 'Invalid result.'; end if;
  if p_result='expired' then
    delete from public.tournament_push_subscriptions where credential_hash=(select credential_hash from public.tournament_push_queue where id=p_id);
  end if;
  update public.tournament_push_queue set
    finished_at=case when p_result='retry' and attempts<4 then null else now() end,
    next_attempt_at=now()+make_interval(secs => 30 * power(2, least(attempts,4))::integer),
    leased_until=null, outcome=p_result
    where id=p_id and finished_at is null;
end;
$$;
revoke all on function public.finish_tournament_push_job(bigint,text) from public, anon, authenticated;
grant execute on function public.finish_tournament_push_job(bigint,text) to service_role;

commit;
