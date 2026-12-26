import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const tournament = '11111111-1111-4111-8111-111111111111';
const broadcast = '22222222-2222-4222-8222-222222222222';
const session = '33333333-3333-4333-8333-333333333333';
const details = {
  title: '', venue: 'Hall', city: 'Austin', state: 'TX',
  scheduledStart: '2027-01-01T12:00:00Z', gameType: '9-Ball', payout: 'private $500',
  displayPayout: true,
  players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 2 }, { name: 'Bob', comment: '', raceTo: 3 }],
  breakFormat: 'WINNER', openingBreaker: 1
};

async function functionFromMigration(file, declaration) {
  const sql = await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
  const start = sql.indexOf(declaration);
  assert.notEqual(start, -1);
  const end = sql.indexOf('$$;', start);
  assert.notEqual(end, -1);
  return sql.slice(start, end + 3);
}

test('standalone matches are private, versioned and retain a completed live broadcast', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create publication supabase_realtime;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function public.director_server_entitled(uuid, text) returns boolean language sql stable as $$
        select $1 = auth.uid() and $1 <> 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid
      $$;
      create function public.can_manage_tdtv_broadcasts() returns boolean language sql stable as $$
        select auth.uid() is not null
      $$;
      create function public.is_platform_admin_user() returns boolean language sql stable as $$
        select auth.uid() = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid
      $$;
      create table public.venues (id uuid primary key);
      create table public.tournaments (
        id uuid primary key, owner_id uuid, name text not null, format text not null, status text not null,
        seeding_method text not null, table_count integer not null, is_template boolean not null,
        entry_fee numeric not null, green_fee numeric not null, payout_positions integer not null,
        venue_id uuid references public.venues(id), sync_snapshot jsonb, sync_deleted_at timestamptz,
        updated_at timestamptz not null default now()
      );
      create table public.tournament_players (
        id uuid primary key, tournament_id uuid references public.tournaments(id),
        display_name text, seed integer, wins integer, losses integer, eliminated boolean
      );
      alter table public.tournaments enable row level security;
      grant usage on schema public, auth to anon, authenticated;
      grant select, insert, update, delete on public.tournaments to authenticated;
      create table public.tdtv_broadcasts (
        broadcast_id uuid primary key, owner_id uuid, tournament_id text, channel_id text,
        relay_session_id uuid, channel_number text, title text, venue_name text, format text,
        time_zone text, public_info jsonb, scheduled_start_at timestamptz, scheduled_end_at timestamptz,
        status text, started_at timestamptz, ended_at timestamptz, cancelled_at timestamptz,
        heartbeat_at timestamptz, created_at timestamptz, updated_at timestamptz
      );
      create table public.tdtv_broadcast_directory (
        broadcast_id uuid, channel_id text, channel_number text, status text, title text, venue_name text, format text,
        time_zone text, public_info jsonb, scheduled_start_at timestamptz, scheduled_end_at timestamptz,
        started_at timestamptz, ended_at timestamptz, heartbeat_at timestamptz, updated_at timestamptz, relay_session_id uuid
      );
      create table public.tournament_camera_presence (
        owner_id uuid, tournament_id text, camera_count integer, updated_at timestamptz
      );
      create table public.tdtv_channel_moderation (channel_id text primary key, state text, changed_at timestamptz default now());
      create table public.tdtv_director_moderation (director_id uuid primary key, revoked boolean, changed_at timestamptz default now());
      create table public.tdtv_moderation_audit (
        actor_id uuid, director_id uuid, channel_id text, broadcast_id uuid, action text, reason text,
        previous_state jsonb, new_state jsonb
      );
      create function public.end_completed_tournament_broadcast() returns trigger language plpgsql as $$
      begin return new; end $$;
      create trigger end_completed_tournament_broadcast after insert or update of status on public.tournaments
        for each row execute function public.end_completed_tournament_broadcast();
      create function public.reject_completed_tournament_broadcast() returns trigger language plpgsql as $$
      begin return new; end $$;
      create trigger reject_completed_tournament_broadcast before insert or update on public.tdtv_broadcasts
        for each row execute function public.reject_completed_tournament_broadcast();
    `);
    await db.exec(await functionFromMigration('20261219130000_tdtv_channel_reuse.sql',
      'create or replace function public.update_tdtv_broadcast_status('));
    await db.exec(await functionFromMigration('20261219140000_tdtv_broadcast_handoff.sql',
      'create or replace function public.update_tdtv_broadcast_session('));
    await db.exec(await functionFromMigration('20261218010000_tdtv_broadcast_moderation.sql',
      'create or replace function public.guard_tdtv_moderation()'));
    await db.exec(await functionFromMigration('20261218010000_tdtv_broadcast_moderation.sql',
      'create or replace function public.admin_moderate_tdtv_broadcast('));
    await db.exec(`create trigger guard_tdtv_moderation before insert or update on public.tdtv_broadcasts
      for each row execute function public.guard_tdtv_moderation()`);
    await db.exec('grant execute on function public.update_tdtv_broadcast_session(uuid, uuid, text, text, timestamptz) to authenticated');
    await db.exec(await readFile(new URL('../migrations/20261218110000_shared_tournament_snapshots.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261223010000_tdtv_live_camera_availability.sql', import.meta.url), 'utf8'));
    // Production has neither historical lifecycle trigger.
    await db.exec(`drop trigger end_completed_tournament_broadcast on public.tournaments;
      drop trigger reject_completed_tournament_broadcast on public.tdtv_broadcasts;
      drop function public.reject_completed_tournament_broadcast()`);
    await db.exec(await readFile(new URL('../migrations/20261223020000_standalone_matches.sql', import.meta.url), 'utf8'));
    const compatibility = await readFile(new URL('../migrations/20261223060000_standalone_lifecycle_compatibility.sql', import.meta.url), 'utf8');
    await db.exec(compatibility);
    await db.exec(compatibility);
    assert.equal((await db.query(`select count(*)::int as n from pg_trigger
      where not tgisinternal and tgname in ('end_completed_tournament_broadcast', 'reject_completed_tournament_broadcast')`)).rows[0].n, 2);
    const lifecycleSnapshot = async () => ({
      functions: (await db.query(`select p.proname, pg_get_functiondef(p.oid) as definition,
        p.proowner::text as owner, p.proacl::text as acl from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in
          ('end_completed_tournament_broadcast', 'reject_completed_tournament_broadcast', 'is_platform_admin_user')
        order by p.proname`)).rows,
      triggers: (await db.query(`select tgname, tgenabled, pg_get_triggerdef(oid) as definition
        from pg_trigger where not tgisinternal and tgname in
          ('end_completed_tournament_broadcast', 'reject_completed_tournament_broadcast') order by tgname`)).rows
    });
    const lifecycleBefore = await lifecycleSnapshot();
    const lobbyReconciliation = await readFile(new URL('../migrations/20261226010000_tdtv_lobby_reconciliation.sql', import.meta.url), 'utf8');
    await db.exec(lobbyReconciliation);
    await db.exec(lobbyReconciliation);
    assert.deepEqual(await lifecycleSnapshot(), lifecycleBefore);
    await db.exec(await readFile(new URL('../migrations/20261223030000_standalone_match_listing.sql', import.meta.url), 'utf8'));
    assert.deepEqual((await db.query("select tablename from pg_publication_tables where pubname = 'supabase_realtime'")).rows,
      [{ tablename: 'standalone_match_public' }]);

    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const createId = randomUUID();
    const create = (input = details, request = createId) => db.query(
      'select public.create_standalone_match($1, $2, $3::jsonb) as result', [tournament, request, JSON.stringify(input)]
    ).then((value) => value.rows[0].result);
    const mutate = (version, command, request = randomUUID()) => db.query(
      'select public.mutate_standalone_match($1, $2, $3, $4::jsonb) as result',
      [tournament, request, version, JSON.stringify(command)]
    ).then((value) => value.rows[0].result);
    const first = await create();
    assert.equal(first.status, 'SCHEDULED');
    assert.equal(first.details.players[1].raceTo, 3);
    const listed = (await db.query('select * from public.get_my_open_standalone_matches()')).rows;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].get_my_open_standalone_matches.tournamentId, tournament);
    assert.deepEqual(await create(), first);
    await assert.rejects(create({ ...details, venue: 'Different' }), /Request ID/);
    await assert.rejects(create(details, randomUUID()), /already exists/);
    await assert.rejects(db.exec('select * from public.standalone_matches'), /permission denied/);
    assert.equal((await db.query(`update public.tournaments set event_type = 'STANDARD' where id = '${tournament}' returning id`)).rows.length, 0);

    const edited = await mutate(1, { action: 'EDIT', details: { ...details, title: 'Edited match' } });
    assert.equal(edited.details.title, 'Edited match');
    assert.equal(edited.version, 2);
    await assert.rejects(mutate(1, { action: 'EDIT', details }), /changed elsewhere/);

    for (const [format, expected] of [['WINNER', 0], ['LOSER', 1], ['ALTERNATE', 0]]) {
      const id = randomUUID();
      const input = { ...details, breakFormat: format, players: [
        { name: 'First', comment: '', raceTo: 1 }, { name: 'Second', comment: '', raceTo: 11 }
      ] };
      await db.query('select public.create_standalone_match($1, $2, $3::jsonb)', [id, randomUUID(), JSON.stringify(input)]);
      const result = await db.query('select public.mutate_standalone_match($1, $2, 1, $3::jsonb) as result',
        [id, randomUUID(), JSON.stringify({ action: 'SCORE', player: 0, delta: 1 })]);
      assert.equal(result.rows[0].result.score.breaker, expected);
    }
    for (const invalidTarget of [0, 12, 1.5]) {
      const invalid = { ...details, players: [{ ...details.players[0], raceTo: invalidTarget }, details.players[1]] };
      await assert.rejects(db.query('select public.create_standalone_match($1, $2, $3::jsonb)',
        [randomUUID(), randomUUID(), JSON.stringify(invalid)]), /Invalid standalone player/);
    }
    const longTitle = { ...details, players: [
      { ...details.players[0], name: 'a'.repeat(60) }, { ...details.players[1], name: 'b'.repeat(60) }
    ] };
    await assert.rejects(db.query('select public.create_standalone_match($1, $2, $3::jsonb)',
      [randomUUID(), randomUUID(), JSON.stringify(longTitle)]), /publication limits/);
    const concurrencyId = randomUUID();
    await db.query('select public.create_standalone_match($1, $2, $3::jsonb)',
      [concurrencyId, randomUUID(), JSON.stringify(details)]);
    const concurrent = await Promise.allSettled([0, 1].map((player) =>
      db.query('select public.mutate_standalone_match($1, $2, 1, $3::jsonb)',
        [concurrencyId, randomUUID(), JSON.stringify({ action: 'SCORE', player, delta: 1 })])));
    assert.equal(concurrent.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(concurrent.filter((result) => result.status === 'rejected').length, 1);

    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.tournament_players')).rows[0].n, 0);
    assert.equal((await db.query('select event_type from public.tournaments where id = $1', [tournament])).rows[0].event_type, 'STANDALONE_MATCH');
    await assert.rejects(db.query('insert into public.tournament_players values ($1,$2)', [randomUUID(), tournament]), /do not accept registered/);
    await assert.rejects(db.query(
      'insert into public.tdtv_broadcasts(broadcast_id, owner_id, tournament_id, channel_id, status) values ($1,$2,$3,$4,$5)',
      [randomUUID(), other, tournament, 'foreign-channel', 'LIVE']), /not owned/);
    await db.exec(`
      insert into public.tdtv_broadcasts
        (broadcast_id, owner_id, tournament_id, channel_id, relay_session_id, channel_number, title,
         venue_name, format, time_zone, public_info, scheduled_start_at, status, started_at, heartbeat_at, created_at, updated_at)
      values ('${broadcast}', '${owner}', '${tournament}', 'channel-1', '${session}', '01', 'Match',
        'Hall', '9-Ball', 'UTC', '{}', now(), 'SCHEDULED', null, null, now(), now());
      insert into public.tdtv_broadcast_directory(broadcast_id, channel_id, channel_number, status, title, venue_name,
        format, time_zone, public_info, scheduled_start_at, started_at, heartbeat_at, updated_at, relay_session_id)
        values ('${broadcast}', 'channel-1', '01', 'SCHEDULED', 'Match', 'Hall', '9-Ball', 'UTC', '{}',
          now(), null, null, now(), '${session}');
      set role authenticated;
    `);
    const scheduledEdit = await mutate(2, { action: 'EDIT', details: { ...details, title: 'Edited match', city: 'Dallas' } });
    assert.equal(scheduledEdit.version, 3);
    await db.exec('reset role');
    const directory = (await db.query('select title, public_info from public.tdtv_broadcast_directory')).rows[0];
    assert.equal(directory.title, 'Edited match');
    assert.equal(directory.public_info.now, 'Edited match');
    assert.equal(directory.public_info.location, 'Dallas, TX');
    assert.ok(!JSON.stringify(directory).includes('private $500'));
    await db.exec(`
      update public.tdtv_broadcasts set status = 'LIVE', started_at = now(), heartbeat_at = now();
      update public.tdtv_broadcast_directory set status = 'LIVE', started_at = now(), heartbeat_at = now();
      insert into public.tournament_camera_presence values ('${owner}', '${tournament}', 1, now());
      set role anon;
    `);
    const publicMatch = (await db.query('select public.get_public_standalone_match($1) as data', [broadcast])).rows[0].data;
    assert.equal(publicMatch.data.players[0].name, 'Alice');
    assert.ok(!JSON.stringify(publicMatch).includes('private $500'));
    assert.ok(!JSON.stringify(publicMatch).includes('payout'));
    assert.equal((await db.query('select count(*)::int as n from public.standalone_match_public')).rows[0].n, 1);
    await assert.rejects(db.exec('select * from public.standalone_match_requests'), /permission denied/);

    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${other}', false)`);
    assert.equal((await db.query('select * from public.get_my_open_standalone_matches()')).rows.length, 0);
    await assert.rejects(db.query('select public.get_standalone_match($1)', [tournament]), /not found/);
    await assert.rejects(mutate(1, { action: 'SCORE', player: 0, delta: 1 }), /not found/);
    await db.exec("select set_config('request.jwt.claim.sub', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', false)");
    await assert.rejects(db.query('select * from public.get_my_open_standalone_matches()'), /active director/);
    await assert.rejects(db.query('select public.create_standalone_match($1, $2, $3::jsonb)',
      [randomUUID(), randomUUID(), JSON.stringify(details)]), /active director/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const request = randomUUID();
    await assert.rejects(mutate(3, { action: 'EDIT', details }), /scheduled broadcast/);
    const scored = await mutate(3, { action: 'SCORE', player: 0, delta: 1 }, request);
    assert.deepEqual(scored.score.scores, [1, 0]);
    assert.equal(scored.score.breaker, 0);
    assert.deepEqual(await mutate(3, { action: 'SCORE', player: 0, delta: 1 }, request), scored);
    await assert.rejects(mutate(3, { action: 'SCORE', player: 1, delta: 1 }, request), /Request ID/);
    await assert.rejects(mutate(3, { action: 'SCORE', player: 1, delta: 1 }), /changed elsewhere/);
    await assert.rejects(mutate(4, { action: 'SCORE', player: 1, delta: -1 }), /between zero/);
    await assert.rejects(mutate(4, { action: 'EDIT', details }), /scheduled/);
    const overridden = await mutate(4, { action: 'BREAKER', player: 1 });
    const undone = await mutate(overridden.version, { action: 'UNDO' });
    assert.deepEqual(undone.score.scores, [0, 0]);
    assert.equal(undone.score.breaker, 1);
    const one = await mutate(undone.version, { action: 'SCORE', player: 0, delta: 1 });
    const two = await mutate(one.version, { action: 'SCORE', player: 0, delta: 1 });
    await assert.rejects(mutate(two.version, { action: 'SCORE', player: 0, delta: 1 }), /Confirm/);
    const completed = await mutate(two.version, { action: 'CONFIRM_WINNER' });
    assert.equal(completed.score.winner, 0);
    assert.equal(completed.status, 'COMPLETED');
    assert.ok((await db.query('select * from public.get_my_open_standalone_matches()')).rows
      .some((row) => row.get_my_open_standalone_matches.tournamentId === tournament));
    assert.equal((await db.query('select * from public.get_standalone_match_history()')).rows.length, 1);
    await db.exec('reset role');
    assert.equal((await db.query('select status from public.tdtv_broadcasts')).rows[0].status, 'LIVE');
    assert.equal((await db.query("select camera_available from public.get_tdtv_broadcast_directory() where channel_id = 'channel-1'")).rows[0].camera_available, true);
    await assert.rejects(db.query('update public.tdtv_broadcasts set relay_session_id = $1 where broadcast_id = $2',
      [randomUUID(), broadcast]), /cannot be restarted or replaced/);
    let revision = (await db.query('select updated_at::text as updated_at from public.tdtv_broadcasts')).rows[0].updated_at;
    await db.exec('set role authenticated');
    await db.query('select * from public.update_tdtv_broadcast_session($1,$2,$3,$4,$5)',
      [broadcast, session, 'channel-1', 'INTERRUPTED', revision]);
    await db.exec('reset role');
    revision = (await db.query('select updated_at::text as updated_at from public.tdtv_broadcasts')).rows[0].updated_at;
    await db.exec('set role authenticated');
    await db.query('select * from public.update_tdtv_broadcast_session($1,$2,$3,$4,$5)',
      [broadcast, session, 'channel-1', 'LIVE', revision]);
    await db.exec('reset role');
    revision = (await db.query('select updated_at::text as updated_at from public.tdtv_broadcasts')).rows[0].updated_at;
    await db.exec('set role authenticated');
    await db.query('select * from public.update_tdtv_broadcast_session($1,$2,$3,$4,$5)',
      [broadcast, session, 'channel-1', 'ENDED', revision]);
    await db.exec('reset role');
    assert.equal((await db.query('select status from public.tdtv_broadcast_directory')).rows[0].status, 'ENDED');
    await db.exec('set role authenticated');
    assert.ok(!(await db.query('select * from public.get_my_open_standalone_matches()')).rows
      .some((row) => row.get_my_open_standalone_matches.tournamentId === tournament));
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.tdtv_lobby_config')).rows[0].n, 1);
    const moderatedBroadcast = randomUUID();
    await db.query(`insert into public.tdtv_broadcasts(broadcast_id, owner_id, tournament_id, channel_id, relay_session_id, status, updated_at)
      values ($1,$2,$3,'moderated',$4,'LIVE',now())`, [moderatedBroadcast, owner, concurrencyId, session]);
    await db.query("insert into public.tdtv_broadcast_directory(broadcast_id, channel_id, status, updated_at) values ($1,'moderated','LIVE',now())", [moderatedBroadcast]);
    await db.exec('set role authenticated');
    await assert.rejects(db.query("select public.admin_moderate_tdtv_broadcast($1,'TERMINATE','Violation')", [moderatedBroadcast]), /administrator required/);
    await db.exec("select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false)");
    await db.query("select public.admin_moderate_tdtv_broadcast($1,'TERMINATE','Violation')", [moderatedBroadcast]);
    await db.exec('reset role');
    assert.equal((await db.query("select status from public.tdtv_broadcast_directory where channel_id = 'moderated'")).rows[0].status, 'ENDED');
    assert.equal((await db.query('select action from public.tdtv_moderation_audit')).rows[0].action, 'TERMINATE');
    await db.exec(`
      insert into public.tournaments(id, owner_id, name, format, status, seeding_method, table_count,
        is_template, entry_fee, green_fee, payout_positions)
        values ('44444444-4444-4444-8444-444444444444', '${owner}', 'Standard', 'SINGLE_ELIMINATION',
          'ACTIVE', 'ENTERED', 1, false, 0, 0, 1);
      insert into public.tdtv_broadcasts(broadcast_id, owner_id, tournament_id, channel_id, relay_session_id, status, updated_at)
        values ('55555555-5555-4555-8555-555555555555', '${owner}', '44444444-4444-4444-8444-444444444444',
          'standard', '${session}', 'LIVE', now());
      insert into public.tdtv_broadcast_directory(broadcast_id, channel_id, status, updated_at)
        values ('55555555-5555-4555-8555-555555555555', 'standard', 'LIVE', now());
      update public.tournaments set status = 'COMPLETED' where id = '44444444-4444-4444-8444-444444444444';
    `);
    assert.equal((await db.query("select status from public.tdtv_broadcast_directory where channel_id = 'standard'")).rows[0].status, 'ENDED');
    await db.exec('set role anon');
    assert.equal((await db.query('select public.get_public_standalone_match($1) as data', [broadcast])).rows[0].data, null);
    assert.equal((await db.query('select count(*)::int as n from public.standalone_match_public')).rows[0].n, 0);

    await db.exec('reset role');
    await db.exec(await readFile(new URL('../migrations/20261220070000_tdtv_public_bracket.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261223050000_standalone_tournament_snapshots.sql', import.meta.url), 'utf8'));
    await db.exec(`
      insert into public.tournaments(id, owner_id, name, format, status, seeding_method, table_count,
        is_template, entry_fee, green_fee, payout_positions)
        values ('66666666-6666-4666-8666-666666666666', '${owner}', 'Standard after repair', 'SINGLE_ELIMINATION',
          'ACTIVE', 'ENTERED', 1, false, 0, 0, 1);
      insert into public.tdtv_broadcasts(broadcast_id, owner_id, tournament_id, channel_id, relay_session_id, status, updated_at)
        values ('77777777-7777-4777-8777-777777777777', '${owner}', '66666666-6666-4666-8666-666666666666',
          'standard-after-repair', '${session}', 'LIVE', now());
      update public.tournaments set status = 'COMPLETED' where id = '66666666-6666-4666-8666-666666666666';
    `);
    assert.equal((await db.query("select status from public.tdtv_broadcasts where broadcast_id = '77777777-7777-4777-8777-777777777777'")).rows[0].status, 'ENDED');
    await assert.rejects(db.exec("update public.tdtv_broadcasts set status = 'LIVE' where broadcast_id = '77777777-7777-4777-8777-777777777777'"), /completed tournament/);
    const newId = randomUUID();
    const standardId = randomUUID();
    const playerIds = [randomUUID(), randomUUID()];
    const matchup = randomUUID();
    const base = {
      id: newId, name: 'Alice vs. Bob', eventType: 'STANDALONE_MATCH', format: 'SINGLE_ELIMINATION',
      status: 'READY', seedingMethod: 'ENTERED', tableCount: 1, isTemplate: false,
      venueId: null, entryFee: 0, greenFee: 0, payoutPositions: 1, bracketGenerated: true,
      result: null, players: playerIds.map((id, i) => ({
        id, displayName: details.players[i].name, seed: i + 1, wins: 0, losses: 0, eliminated: false
      })),
      matches: [{ id: matchup, round: 1, slot: 0, entrants: playerIds,
        winnerId: null, loserId: null, state: 'PENDING', result: null }],
      tableAssignments: { '1': matchup }, standaloneDetails: details
    };
    const save = async (id, version, snapshot) => (await db.query(
      'select public.save_director_tournament($1,$2,$3,$4::jsonb,false) as result',
      [owner, id, version, JSON.stringify(snapshot)]
    )).rows[0].result;
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const standardSnapshot = { ...base, id: standardId, eventType: 'STANDARD' };
    delete standardSnapshot.standaloneDetails;
    standardSnapshot.players = standardSnapshot.players.map((p) => ({ ...p, id: randomUUID() }));
    standardSnapshot.matches = [{ ...standardSnapshot.matches[0], entrants: standardSnapshot.players.map((p) => p.id) }];
    assert.equal((await save(standardId, 0, standardSnapshot)).status, 'saved');
    await assert.rejects(save(newId, 0, { ...base, tableCount: 2 }), /Invalid standalone two-player/);
    const saved = await save(newId, 0, base);
    assert.equal(saved.status, 'saved');
    assert.equal(saved.snapshot.eventType, 'STANDALONE_MATCH');
    assert.equal(saved.snapshot.matches[0].state, 'READY');
    assert.equal(saved.snapshot.tableAssignments['1'], matchup);
    assert.ok(!JSON.stringify(saved.snapshot).includes('private $500'));
    const initial = (await db.query('select public.get_standalone_match($1) as m', [newId])).rows[0].m;
    assert.equal(initial.details.payout, 'private $500');
    assert.deepEqual(initial.details.players.map((p) => p.raceTo), [2, 3]);
    const stale = await save(newId, 0, base);
    assert.equal(stale.status, 'conflict');
    await assert.rejects(save(newId, saved.revision, { ...saved.snapshot, status: 'COMPLETED' }), /match controls/);
    await assert.rejects(db.query('select public.save_standard_director_tournament($1,$2,0,$3::jsonb,false)',
      [owner, randomUUID(), JSON.stringify(standardSnapshot)]), /permission denied/);
    const legacy = (await db.query('select public.get_standalone_match($1) as m', [concurrencyId])).rows[0].m;
    const legacyRevision = Number((await db.query('select sync_revision from public.tournaments where id = $1', [concurrencyId])).rows[0].sync_revision);
    const legacyPlayers = [randomUUID(), randomUUID()];
    const legacyMatchId = randomUUID();
    const legacySnapshot = {
      ...base, id: concurrencyId,
      players: base.players.map((p, i) => ({ ...p, id: legacyPlayers[i] })),
      matches: [{ ...base.matches[0], id: legacyMatchId, entrants: legacyPlayers }],
      tableAssignments: { '1': legacyMatchId }
    };
    delete legacySnapshot.standaloneDetails;
    const attached = await save(concurrencyId, legacyRevision, legacySnapshot);
    assert.equal(attached.status, 'saved');
    assert.equal(attached.snapshot.matches[0].state, 'IN_PROGRESS');
    assert.deepEqual((await db.query('select public.get_standalone_match($1) as m', [concurrencyId])).rows[0].m.score, legacy.score);
    await db.exec(`select set_config('request.jwt.claim.sub', '${other}', false)`);
    await assert.rejects(save(newId, saved.revision, saved.snapshot), /active director account/);
    await assert.rejects(db.query('select public.save_director_tournament($1,$2,$3,$4::jsonb,false)',
      [other, newId, saved.revision, JSON.stringify(saved.snapshot)]), /not available/);
    await assert.rejects(db.query('select public.get_standalone_match($1)', [newId]), /not found/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false); reset role`);
    assert.equal((await db.query('select count(*)::int as n from public.tournament_players where tournament_id = $1', [newId])).rows[0].n, 2);
    await assert.rejects(db.query('delete from public.tournament_players where tournament_id = $1', [newId]), /do not accept registered/);
    const liveId = randomUUID();
    await db.query(`insert into public.tdtv_broadcasts(broadcast_id, owner_id, tournament_id, channel_id, relay_session_id, status, updated_at)
      values ($1,$2,$3,'new-live',$4,'LIVE',now())`, [liveId, owner, newId, session]);
    await db.query("insert into public.tdtv_broadcast_directory(broadcast_id, channel_id, status, updated_at) values ($1,'new-live','LIVE',now())", [liveId]);
    await db.exec('set role authenticated');
    const scoreNew = async (version, command) => (await db.query(
      'select public.mutate_standalone_match($1,$2,$3,$4::jsonb) as result',
      [newId, randomUUID(), version, JSON.stringify(command)]
    )).rows[0].result;
    const firstRack = await scoreNew(1, { action: 'SCORE', player: 0, delta: 1 });
    const changedSinceSnapshot = await save(newId, saved.revision, saved.snapshot);
    assert.equal(changedSinceSnapshot.status, 'conflict');
    assert.equal(changedSinceSnapshot.snapshot.matches[0].state, 'IN_PROGRESS');
    assert.ok(!JSON.stringify(changedSinceSnapshot).includes('private $500'));
    await assert.rejects(scoreNew(1, { action: 'SCORE', player: 1, delta: 1 }), /changed elsewhere/);
    const changedBreaker = await scoreNew(firstRack.version, { action: 'BREAKER', player: 1 });
    const undo = await scoreNew(changedBreaker.version, { action: 'UNDO' });
    assert.deepEqual(undo.score.scores, [0, 0]);
    assert.equal(undo.score.breaker, 1);
    const rackAgain = await scoreNew(undo.version, { action: 'SCORE', player: 0, delta: 1 });
    const corrected = await scoreNew(rackAgain.version, { action: 'SCORE', player: 0, delta: -1 });
    assert.deepEqual(corrected.score.scores, [0, 0]);
    const firstFinalRack = await scoreNew(corrected.version, { action: 'SCORE', player: 0, delta: 1 });
    const secondRack = await scoreNew(firstFinalRack.version, { action: 'SCORE', player: 0, delta: 1 });
    const final = await scoreNew(secondRack.version, { action: 'CONFIRM_WINNER' });
    assert.equal(final.score.winner, 0);
    await db.exec('reset role');
    const row = (await db.query('select event_type, status, sync_snapshot from public.tournaments where id = $1', [newId])).rows[0];
    assert.equal(row.event_type, 'STANDALONE_MATCH');
    assert.equal(row.status, 'COMPLETED');
    assert.equal(row.sync_snapshot.matches[0].result.score, '2-0');
    assert.equal(row.sync_snapshot.matches[0].winnerId, playerIds[0]);
    assert.equal((await db.query('select status from public.tdtv_broadcasts where broadcast_id = $1', [liveId])).rows[0].status, 'LIVE');
    await db.exec('set role anon');
    const projected = (await db.query('select public.get_public_standalone_match($1) as data', [liveId])).rows[0].data;
    assert.equal(projected.data.players[0].score, 2);
    assert.ok(!JSON.stringify(projected).includes('payout'));
    const publicBracket = (await db.query('select public.get_tdtv_public_bracket($1) as data', [liveId])).rows[0].data;
    assert.equal(publicBracket.matches[0].score, '2-0');
    assert.ok(!JSON.stringify(publicBracket).includes('private $500'));

    await db.exec('reset role');
    await db.exec(await readFile(new URL('../migrations/20261226070000_delete_standalone_match.sql', import.meta.url), 'utf8'));
    assert.equal((await db.query("select has_function_privilege('anon','public.delete_director_standalone_match(uuid,bigint)','execute') as allowed")).rows[0].allowed, false);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${other}', false)`);
    await assert.rejects(db.query('select public.delete_director_standalone_match($1, 0)', [newId]), /not available/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false)`);
    await assert.rejects(db.query('select public.delete_director_standalone_match($1, 0)', [standardId]), /not available/);
    const deletionRevision = Number((await db.query('select sync_revision from public.tournaments where id = $1', [newId])).rows[0].sync_revision);
    const conflict = (await db.query('select public.delete_director_standalone_match($1, 0) as result', [newId])).rows[0].result;
    assert.equal(conflict.status, 'conflict');
    await assert.rejects(db.query('select public.delete_director_standalone_match($1, $2)', [newId, deletionRevision]), /End or cancel/);
    await db.exec('reset role');
    await db.query("update public.tdtv_broadcasts set status = 'ENDED' where broadcast_id = $1", [liveId]);
    await db.exec('set role authenticated');
    const deleted = (await db.query('select public.delete_director_standalone_match($1, $2) as result', [newId, deletionRevision])).rows[0].result;
    assert.equal(deleted.status, 'saved');
    assert.equal(deleted.deleted, true);
    assert.equal(Number(deleted.revision), deletionRevision + 1);
    assert.equal((await db.query('select public.delete_director_standalone_match($1, $2) as result', [newId, deletionRevision])).rows[0].result.status, 'saved');
    await assert.rejects(db.query('select public.get_standalone_match($1)', [newId]), /not found/);
    await assert.rejects(scoreNew(final.version, { action: 'UNDO' }), /not found/);
    assert.equal((await db.query('select * from public.get_standalone_match_history()')).rows
      .some((item) => item.get_standalone_match_history.tournamentId === newId), false);
    assert.equal((await db.query('select * from public.get_my_open_standalone_matches()')).rows
      .some((item) => item.get_my_open_standalone_matches.tournamentId === newId), false);
    await db.exec('reset role');
    await assert.rejects(db.query("update public.tdtv_broadcasts set status = 'LIVE' where broadcast_id = $1", [liveId]), /deleted/);
    assert.equal((await db.query('select count(*)::int as n from public.tournament_players where tournament_id = $1', [newId])).rows[0].n, 2);
  } finally {
    await db.close();
  }
});
