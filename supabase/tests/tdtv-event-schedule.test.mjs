import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

async function functionFrom(file, declaration) {
  const sql = await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
  const start = sql.indexOf(declaration);
  assert.notEqual(start, -1);
  const end = sql.indexOf('$$;', start);
  assert.notEqual(end, -1);
  return sql.slice(start, end + 3);
}

test('public event schedules do not reserve channels and follow the real broadcast lifecycle', async () => {
  const db = new PGlite();
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const ids = ['one', 'two', 'three', 'private', 'tournament', 'standard-link'];
  const details = {
    title: '', venue: 'Hall', city: 'Kyle', state: 'TX', gameType: '9-Ball',
    scheduledStart: '2099-01-01T12:00:00Z', payout: 'private payout',
    players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 7 }, { name: 'Bob', comment: '', raceTo: 9 }]
  };
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, banned_until timestamptz);
      create table public.profiles(id uuid primary key, email text, role text, tier text, status text, verified boolean);
      create table public.platform_admin_config(admin_email text, is_active boolean);
      create table public.tdtv_director_moderation(director_id uuid, revoked boolean);
      create table public.tdtv_channel_moderation(channel_id text, state text);
      create function public.can_manage_tdtv_broadcasts() returns boolean language sql stable as $$
        select exists (select 1 from public.profiles p where p.id = auth.uid()
          and p.status = 'ACTIVE' and p.tier = 'PRO_PLUS') $$;
      create table public.tournaments(id text primary key, owner_id uuid, event_type text, status text,
        sync_deleted_at timestamptz, sync_snapshot jsonb, is_template boolean default false);
      create table public.standalone_matches(tournament_id text, owner_id uuid, details jsonb, score jsonb, status text);
      create table public.tdtv_broadcasts(
        owner_id uuid, tournament_id text, broadcast_id uuid not null default gen_random_uuid(),
        relay_session_id uuid not null default gen_random_uuid(), channel_id text, channel_number text, title text,
        venue_name text, format text, time_zone text, public_info jsonb, scheduled_start_at timestamptz,
        scheduled_end_at timestamptz, status text, started_at timestamptz, ended_at timestamptz,
        cancelled_at timestamptz, heartbeat_at timestamptz, created_at timestamptz default now(),
        updated_at timestamptz default now(), primary key(owner_id, tournament_id));
      create unique index active_channel on public.tdtv_broadcasts(channel_id) where status not in ('ENDED', 'CANCELLED');
      create table public.tdtv_broadcast_directory(
        broadcast_id uuid, relay_session_id uuid default gen_random_uuid(), channel_id text primary key,
        channel_number text, title text, venue_name text, format text, time_zone text, public_info jsonb,
        scheduled_start_at timestamptz, scheduled_end_at timestamptz, status text, started_at timestamptz,
        ended_at timestamptz, heartbeat_at timestamptz, updated_at timestamptz);
      create function public.get_tdtv_broadcast_directory()
      returns table (broadcast_id uuid, channel_id text, channel_number text, title text, venue_name text,
        format text, time_zone text, public_info jsonb, scheduled_start_at timestamptz,
        scheduled_end_at timestamptz, status text, started_at timestamptz, ended_at timestamptz,
        heartbeat_at timestamptz, updated_at timestamptz, relay_session_id uuid, camera_available boolean)
      language sql stable as $$
        select d.broadcast_id, d.channel_id, d.channel_number, d.title, d.venue_name, d.format, d.time_zone,
          d.public_info, d.scheduled_start_at, d.scheduled_end_at, d.status, d.started_at, d.ended_at,
          d.heartbeat_at, d.updated_at, d.relay_session_id, true from public.tdtv_broadcast_directory d $$;
      insert into auth.users(id,email) values ('${owner}','owner@example.invalid'),('${other}','other@example.invalid');
      insert into public.profiles values ('${owner}','owner@example.invalid','TD','PRO_PLUS','ACTIVE',false),
        ('${other}','other@example.invalid','TD','BASIC','ACTIVE',false);
      grant usage on schema public, auth to anon, authenticated;
    `);
    await db.exec(await functionFrom('20261223020000_standalone_matches.sql', 'create function public.standalone_public_data('));
    await db.exec(await functionFrom('20261219130000_tdtv_channel_reuse.sql', 'create or replace function public.publish_tdtv_broadcast('));
    await db.exec(await functionFrom('20261219130000_tdtv_channel_reuse.sql', 'create or replace function public.update_tdtv_broadcast_status('));
    await db.exec(await functionFrom('20261219140000_tdtv_broadcast_handoff.sql', 'create or replace function public.go_live_tdtv_broadcast('));
    await db.exec(await readFile(new URL('../migrations/20261223040000_standalone_broadcast_initiation.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261224010000_tdtv_event_schedule.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261224020000_public_event_links.sql', import.meta.url), 'utf8'));
    const recoveryMigration = await readFile(new URL('../migrations/20261225010000_interrupted_event_schedule.sql', import.meta.url), 'utf8');
    await db.exec(recoveryMigration.replace(/\r\n/g, '\n'));
    for (const id of ids) {
      await db.query(`insert into public.tournaments values ($1,$2,$3,'READY',null,$4::jsonb,false)`,
        [id, owner, ['tournament', 'standard-link'].includes(id) ? 'STANDARD' : 'STANDALONE_MATCH', JSON.stringify({ name: 'Open', venueName: 'Hall', city: 'Kyle', state: 'TX', gameFormat: '9 Ball' })]);
      if (!['tournament', 'standard-link'].includes(id)) await db.query('insert into public.standalone_matches values ($1,$2,$3::jsonb,$4::jsonb,$5)',
        [id, owner, JSON.stringify(details), JSON.stringify({ scores: [0, 0], breaker: 0, winner: null }), 'SCHEDULED']);
    }
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const setSchedule = (id, show = true) => db.query(
      'select public.set_tdtv_event_schedule($1,$2,$3)', [id, details.scheduledStart, show]);
    for (const id of ids.slice(0, 3)) await setSchedule(id);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.tdtv_broadcasts')).rows[0].n, 0);
    await db.exec('set role anon');
    let rows = (await db.query('select * from public.get_tdtv_event_schedule()')).rows;
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0].players.map((p) => p.raceTo), [7, 9]);
    assert.ok(!JSON.stringify(rows).includes('private payout'));
    assert.ok(!JSON.stringify(rows).includes('private'));
    const publicEvent = (id) => db.query('select public.get_public_tdtv_event($1) as event', [id]).then((result) => result.rows[0].event);
    const scheduled = await publicEvent('one');
    assert.equal(scheduled.status, 'SCHEDULED');
    assert.equal(scheduled.channelId, null);
    assert.equal(scheduled.players[1].raceTo, 9);
    assert.equal(await publicEvent('private'), null);
    assert.ok(!JSON.stringify(scheduled).includes('private payout'));
    const payload = (id, channel) => JSON.stringify({ tournament_id: id, channel_id: channel, channel_number: '17',
      title: 'Event', venue_name: 'Hall', format: '9-Ball', time_zone: 'UTC',
      scheduled_start_at: details.scheduledStart, public_info: {} });
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    await db.query('select * from public.go_live_tdtv_broadcast($1::jsonb)', [payload('tournament', 'channel-1')]);
    await db.exec('reset role; set role anon');
    assert.equal((await db.query('select count(*)::int as n from public.get_tdtv_event_schedule()')).rows[0].n, 3);
    assert.equal((await db.query('select tournament_id from public.get_tdtv_directory_with_event_ids()')).rows[0].tournament_id, null);
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${other}', false)`);
    await assert.rejects(setSchedule('private'), /entitlement/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false)`);
    await setSchedule('two', false);
    await db.exec('reset role');
    await db.query("update public.standalone_matches set details = jsonb_set(details, '{venue}', '\"New Hall\"') where tournament_id = 'one'");
    await db.exec('set role anon');
    rows = (await db.query('select * from public.get_tdtv_event_schedule()')).rows;
    assert.equal(rows.length, 2);
    assert.equal(rows.find((row) => row.tournament_id === 'one').venue, 'New Hall');
    assert.equal(await publicEvent('two'), null);
    assert.equal((await publicEvent('one')).venue, 'New Hall');
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    await db.exec(`reset role; update public.profiles set tier = 'PRO_PLUS' where id = '${other}';
      set role authenticated; select set_config('request.jwt.claim.sub', '${other}', false)`);
    await assert.rejects(setSchedule('private'), /not found/);
    await assert.rejects(db.query('select * from public.go_live_tdtv_broadcast($1::jsonb)',
      [payload('foreign-event', 'channel-1')]), /another director/);
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const live = (await db.query('select * from public.go_live_standalone_match($1::jsonb)', [payload('one', 'channel-1')])).rows[0];
    await db.exec('reset role; set role anon');
    rows = (await db.query('select * from public.get_tdtv_event_schedule()')).rows;
    assert.equal(rows.filter((row) => row.tournament_id === 'one').length, 1);
    assert.equal(rows.find((row) => row.tournament_id === 'one').status, 'LIVE');
    assert.equal(rows.find((row) => row.tournament_id === 'one').channel_id, 'channel-1');
    assert.equal((await db.query('select tournament_id from public.get_tdtv_directory_with_event_ids()')).rows[0].tournament_id, 'one');
    assert.equal((await publicEvent('one')).status, 'LIVE');
    assert.equal((await publicEvent('one')).channelId, 'channel-1');
    await db.exec(`reset role;
      update public.tdtv_broadcasts set heartbeat_at=now()-interval '8 minutes' where broadcast_id='${live.broadcast_id}';
      update public.tdtv_broadcast_directory set heartbeat_at=now()-interval '8 minutes' where broadcast_id='${live.broadcast_id}';
      set role anon`);
    rows = (await db.query('select * from public.get_tdtv_event_schedule()')).rows;
    const interrupted = rows.find((row) => row.tournament_id === 'one');
    assert.equal(interrupted.status, 'INTERRUPTED');
    assert.equal(interrupted.broadcast_id, live.broadcast_id);
    assert.equal(interrupted.channel_id, 'channel-1');
    assert.equal(rows.find((row) => row.tournament_id === 'three').status, 'SCHEDULED');
    await db.exec(`reset role;
      create temporary table saved_directory as select * from public.tdtv_broadcast_directory where broadcast_id='${live.broadcast_id}';
      delete from public.tdtv_broadcast_directory where broadcast_id='${live.broadcast_id}'; set role anon`);
    rows = (await db.query('select * from public.get_tdtv_event_schedule()')).rows;
    assert.equal(rows.find((row) => row.tournament_id === 'one').status, 'INTERRUPTED');
    assert.equal(rows.find((row) => row.tournament_id === 'one').broadcast_id, live.broadcast_id);
    await db.exec(`reset role; insert into public.tdtv_broadcast_directory select * from saved_directory; set role anon`);
    await db.exec(`reset role; update public.tdtv_broadcast_directory set heartbeat_at=now() where broadcast_id='${live.broadcast_id}'; set role anon`);
    assert.equal((await db.query("select status from public.get_tdtv_event_schedule() where tournament_id='one'")).rows[0].status, 'LIVE');
    await db.exec(`reset role; insert into public.tdtv_channel_moderation values ('channel-1','TERMINATED'); set role anon`);
    assert.equal((await db.query("select count(*)::int as n from public.get_tdtv_event_schedule() where tournament_id='one'")).rows[0].n, 0);
    await db.exec(`reset role; delete from public.tdtv_channel_moderation where channel_id='channel-1'; set role anon`);
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    await assert.rejects(db.query('select * from public.go_live_standalone_match($1::jsonb)',
      [payload('one', 'channel-2')]), /already published on a different TDTV channel/);
    // Simulate an existing publication being reassigned outside this workflow.
    await db.exec(`reset role; update public.tdtv_broadcasts set channel_id='channel-2' where tournament_id='one';
      update public.tdtv_broadcast_directory set channel_id='channel-2' where broadcast_id='${live.broadcast_id}';
      set role anon`);
    assert.equal((await publicEvent('one')).channelId, 'channel-2');
    await db.exec(`reset role; update public.tdtv_broadcasts set channel_id='channel-1' where tournament_id='one';
      update public.tdtv_broadcast_directory set channel_id='channel-1' where broadcast_id='${live.broadcast_id}';
      set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    await db.query('select * from public.update_tdtv_broadcast_status($1,$2,$3)', ['channel-1', 'ENDED', live.updated_at]);
    await db.exec('reset role; set role anon');
    rows = (await db.query('select * from public.get_tdtv_event_schedule()')).rows;
    assert.deepEqual(rows.map((row) => row.tournament_id), ['three']);
    assert.equal((await publicEvent('one')).status, 'ENDED');
    assert.equal((await publicEvent('one')).channelId, null);
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    await setSchedule('standard-link');
    await db.exec('reset role; set role anon');
    assert.equal((await publicEvent('standard-link')).eventType, 'STANDARD');
    assert.equal((await publicEvent('standard-link')).title, 'Open');
    await db.exec('reset role');
    await db.query(`update public.standalone_matches set status='COMPLETED', score=$1::jsonb where tournament_id='one'`,
      [JSON.stringify({ scores: [7, 5], winner: 0, breaker: 1 })]);
    await db.exec(`update public.tdtv_event_schedule set scheduled_start_at = now() - interval '30 days' where tournament_id = 'one'`);
    await db.exec('set role anon');
    assert.equal((await publicEvent('one')).winner, 0);
    assert.equal((await publicEvent('one')).players[0].score, 7);
    await db.exec(`reset role; insert into public.tdtv_director_moderation values ('${owner}', true); set role anon`);
    assert.equal(await publicEvent('one'), null);
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int as n from public.tdtv_broadcasts where channel_id='channel-1' and status not in ('ENDED','CANCELLED')")).rows[0].n, 0);
  } finally {
    await db.close();
  }
});
