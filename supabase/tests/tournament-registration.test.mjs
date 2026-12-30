import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const id = (n) => `${n}0000000-0000-4000-8000-000000000000`;
const director = id(1), alice = id(2), bob = id(3), carol = id(4), outsider = id(5), venueManager = id(6);
const tid = id(7), venue = id(8);
const KEY = 'A'.repeat(87), AUTH = 'A'.repeat(22);
const endpoint = (name) => `https://fcm.googleapis.com/fcm/send/${name}`;

async function setup(idType) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create type public.subscription_tier as enum ('BASIC','PRO','PRO_PLUS','VENUE');
    create table public.profiles(id uuid primary key, name text, username text, email text,
      role text default 'USER', tier public.subscription_tier default 'BASIC', status text default 'ACTIVE');
    create table public.viewer_profiles(user_id uuid, first_name text, last_name text);
    create table public.player_profiles(user_id uuid, first_name text, last_name text);
    create table public.venues(id uuid primary key, name text, slug text unique, status text default 'ACTIVE');
    create table public.tournaments(id ${idType} primary key, owner_id uuid, name text, status text, venue_id uuid,
      is_template boolean default false, sync_deleted_at timestamptz, sync_snapshot jsonb);
    create table public.tdtv_broadcasts(tournament_id text, channel_id text, status text, heartbeat_at timestamptz);
    create table public.tournament_push_subscriptions(credential_hash bytea, endpoint text);
    create table public.tournament_notification_credentials(credential_hash bytea, tournament_id text,
      player_id text, revoked_at timestamptz, expires_at timestamptz);
    create function public.director_server_entitled(uuid, text) returns boolean language sql as $$ select true $$;
    create function public.tournament_participant_limit(public.subscription_tier) returns integer
      language sql immutable as $$ select case $1 when 'BASIC' then 16 else 128 end $$;
    insert into auth.users values ('${director}'),('${alice}'),('${bob}'),('${carol}'),('${outsider}'),('${venueManager}');
    insert into public.profiles(id,name,username,email,role) values
      ('${director}','Dana','dana-td','d@example.test','TD'), ('${alice}','Alice','alice','a@example.test','USER'),
      ('${bob}','Bob','bob','b@example.test','USER'), ('${carol}','Carol',null,'c@example.test','USER'),
      ('${outsider}','Out',null,'o@example.test','TD'), ('${venueManager}','Val','val','v@example.test','VENUE_ADMIN');
    insert into public.venues values ('${venue}','The Parlor Room','parlor-room','ACTIVE');
    insert into public.tournaments values ('${tid}','${director}','Open','DRAFT','${venue}',false,null,
      '{"name":"Friday Open","status":"DRAFT","format":"SINGLE_ELIMINATION","winnersRaceTo":3,"entryFee":10,
        "players":[],"matches":[],"tableAssignments":{}}');
  `);
  for (const name of ['20261230010000_tournament_registration', '20261230020000_account_push_notifications']) {
    await db.exec(await readFile(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8'));
  }
  // Upgraded projects have no tournaments.name column; the snapshot carries the name.
  if (idType === 'text') await db.exec('alter table public.tournaments drop column name');
  const as = async (user) => {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [user ?? '']);
    await db.exec(`set role ${user ? 'authenticated' : 'anon'}`);
  };
  const rpc = async (name, ...args) => (await db.query(
    `select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args)).rows[0].v;
  const admin = async (sql, args) => { await db.exec('reset role'); return (await db.query(sql, args)).rows; };
  return { db, as, rpc, admin };
}

async function open({ as, rpc }, settings = {}) {
  await as(director);
  const listing = await rpc('ensure_tournament_listing', tid);
  await rpc('update_tournament_listing', tid, JSON.stringify({ listed: true, registrationState: 'OPEN', ...settings }));
  return listing.code;
}

async function join({ as, rpc }, user, code, first) {
  await as(user);
  await rpc('save_my_participant_profile', first, 'Player');
  return rpc('register_for_tournament', code);
}

const entries = async ({ as, rpc }) => { await as(director); return (await rpc('list_tournament_registrations', tid)).entries; };

for (const idType of ['text', 'uuid']) test(`public links expose no private data and registration is unique and authorized (${idType} ids)`, async () => {
  const env = await setup(idType); const { db, as, rpc } = env;
  try {
    const code = await open(env);
    assert.match(code, /^[0-9A-F]{8}$/);
    await as(null);
    const card = await rpc('get_public_tournament', code);
    assert.equal(card.name, 'Friday Open');
    assert.equal(card.directorSlug, 'dana-td');
    assert.equal(card.registrationState, 'OPEN');
    assert.equal((await rpc('list_public_tournaments', 'venue', 'parlor-room')).tournaments.length, 1);
    assert.equal((await rpc('list_public_tournaments', 'director', 'dana-td')).tournaments.length, 1);
    assert.ok(await rpc('get_public_tournament_bracket', code));
    await assert.rejects(rpc('register_for_tournament', code), /permission denied/);
    await assert.rejects(db.query('select * from public.tournament_registrations'), /permission denied/);

    assert.equal(await join(env, alice, code, 'Alice'), 'PENDING');
    assert.equal(await rpc('register_for_tournament', code), 'PENDING');
    assert.equal(await join(env, director, code, 'Dana'), 'PENDING');
    assert.equal(await join(env, venueManager, code, 'Val'), 'PENDING');
    assert.equal((await entries(env)).length, 3);
    await as(null);
    assert.doesNotMatch(JSON.stringify(await rpc('get_public_tournament', code)), /example\.test|UNPAID|Alice/);

    await as(outsider);
    await assert.rejects(rpc('list_tournament_registrations', tid), /authorized/);
    await assert.rejects(rpc('director_update_registration', tid, 'x', 'paid'), /authorized/);
    await as(director);
    const rows = (await entries(env));
    const a = rows.find((row) => row.name === 'Alice Player');
    await rpc('director_update_registration', tid, a.playerId, 'approve');
    await rpc('director_update_registration', tid, a.playerId, 'waived');
    await rpc('director_update_registration', tid, a.playerId, 'paid');
    await as(alice);
    const mine = await rpc('get_my_tournament', code);
    assert.deepEqual([mine.registration.status, mine.registration.paymentStatus], ['CONFIRMED', 'PAID']);
    await rpc('withdraw_registration', code);
    assert.equal(await rpc('register_for_tournament', code), 'PENDING');
    await as(director);
    await rpc('director_update_registration', tid, a.playerId, 'decline');
    await as(alice);
    await assert.rejects(rpc('register_for_tournament', code), /contact the tournament director/);
  } finally { await db.close(); }
});

for (const idType of ['text', 'uuid']) test(`capacity counts manual players, waitlists overflow and blocks closed or full registration (${idType} ids)`, async () => {
  const env = await setup(idType); const { db, as, rpc, admin } = env;
  try {
    const roster = Array.from({ length: 15 }, (_, i) => ({ id: `m${i}`, displayName: `Walk ${i}` }));
    await admin(`update public.tournaments set sync_snapshot=jsonb_set(sync_snapshot,'{players}',$1::jsonb) where id='${tid}'`, [JSON.stringify(roster)]);
    const code = await open(env, { requiresApproval: false });
    assert.equal(await join(env, alice, code, 'Alice'), 'CONFIRMED');
    assert.equal(await join(env, bob, code, 'Bob'), 'WAITLISTED');
    await as(director);
    const b = (await entries(env)).find((row) => row.name === 'Bob Player');
    await assert.rejects(rpc('director_update_registration', tid, b.playerId, 'approve'), /full/);
    await assert.rejects(rpc('director_update_registration', tid, null, 'add', 'Extra'), /full/);
    await rpc('director_update_registration', tid, 'm0', 'remove');
    await rpc('director_update_registration', tid, b.playerId, 'approve');
    await rpc('update_tournament_listing', tid, JSON.stringify({ waitlistEnabled: false }));
    await as(carol);
    await rpc('save_my_participant_profile', 'Carol', 'Player');
    await assert.rejects(rpc('register_for_tournament', code), /full/);
    await as(director);
    await rpc('update_tournament_listing', tid, JSON.stringify({ registrationState: 'CLOSED' }));
    await as(carol);
    await assert.rejects(rpc('register_for_tournament', code), /not open/);
    await as(null);
    await assert.rejects(rpc('tournament_occupancy', tid), /permission denied/);
  } finally { await db.close(); }
});

for (const idType of ['text', 'uuid']) test(`manual entries link to accounts only with director approval, preserving payment and position (${idType} ids)`, async () => {
  const env = await setup(idType); const { db, as, rpc, admin } = env;
  try {
    await admin(`update public.tournaments set sync_snapshot=jsonb_set(sync_snapshot,'{players}',
      '[{"id":"walk","displayName":"Alice Player"}]') where id='${tid}'`);
    const code = await open(env);
    await rpc('director_update_registration', tid, 'walk', 'paid');
    await as(alice);
    await rpc('request_account_link', code, 'Alice Player');
    assert.equal((await rpc('get_my_tournament', code)).registration, null);
    await as(director);
    const [request] = (await rpc('list_tournament_registrations', tid)).linkRequests;
    await as(outsider);
    await assert.rejects(rpc('resolve_account_link', request.id, true, 'walk'), /authorized/);
    await as(director);
    await rpc('resolve_account_link', request.id, true, 'walk');
    await as(alice);
    const mine = await rpc('get_my_tournament', code);
    assert.deepEqual([mine.registration.playerId, mine.registration.paymentStatus], ['walk', 'PAID']);
    assert.equal((await entries(env)).length, 1);
    await as(bob);
    await rpc('request_account_link', code, 'Alice Player');
    await as(director);
    const [second] = (await rpc('list_tournament_registrations', tid)).linkRequests;
    await assert.rejects(rpc('resolve_account_link', second.id, true, 'walk'), /already linked/);
  } finally { await db.close(); }
});

for (const idType of ['text', 'uuid']) test(`account devices receive assignments once, stale and previous-account deliveries are dropped (${idType} ids)`, async () => {
  const env = await setup(idType); const { db, as, rpc, admin } = env;
  try {
    const code = await open(env, { requiresApproval: false });
    await join(env, alice, code, 'Alice');
    await rpc('save_account_push_subscription', endpoint('phone'), KEY, AUTH);
    await rpc('save_account_push_subscription', endpoint('tablet'), KEY, AUTH);
    await join(env, bob, code, 'Bob');
    await rpc('set_notification_choice', 'DECLINED');
    const rows = await entries(env);
    assert.deepEqual(rows.map((row) => row.notifications), ['enabled', 'declined']);
    const [a, b] = rows.map((row) => row.playerId);
    const claim = async () => (await admin('select * from public.claim_participant_push_job()'))[0];
    const drain = async () => {
      const jobs = [];
      for (let job = await claim(); job; job = await claim()) {
        jobs.push(job);
        await rpc('finish_participant_push_job', job.id, 'accepted');
      }
      return jobs;
    };
    await drain();
    const update = (path, value) => admin(
      `update public.tournaments set sync_snapshot=jsonb_set(sync_snapshot,'{${path}}',$1::jsonb) where id='${tid}'`,
      [JSON.stringify(value)]);
    await update('players', [{ id: a, displayName: 'Alice Player' }, { id: b, displayName: 'Michael Davis' }]);
    await update('matches', [{ id: 'm1', state: 'PENDING', round: 1, slot: 0, entrants: [a, b] }]);
    await update('status', 'ACTIVE');
    await drain();
    await update('tableAssignments', { 4: 'm1' });
    await update('name', 'Friday Open');
    const assigned = await drain();
    assert.equal(assigned.length, 2);
    assert.equal(assigned[0].title, "TDTV — You're Up!");
    assert.equal(assigned[0].body, 'Table 4 against Michael Davis. Race to 3.');
    assert.equal(assigned[0].path, `/join/${code}`);

    await update('tableAssignments', { 5: 'm1' });
    await update('tableAssignments', { 6: 'm1' });
    const moved = await drain();
    assert.equal(moved.length, 2);
    assert.match(moved[0].body, /^Table 6/);
    assert.equal(moved[0].kind, 'table_reassigned');

    await as(alice);
    await rpc('acknowledge_table_assignment', code);
    assert.equal((await rpc('get_my_tournament', code)).match.acknowledged, true);
    assert.equal((await entries(env))[0].acknowledged, true);

    await as(director);
    assert.equal(await rpc('send_tournament_notification', tid, 'final_call', a), 1);
    // The same phone signs in to another account: nothing queued for Alice may reach it.
    await as(bob);
    await rpc('save_account_push_subscription', endpoint('phone'), KEY, AUTH);
    const remaining = await drain();
    assert.deepEqual(remaining.map((job) => job.endpoint), [endpoint('tablet')]);

    await as(director);
    await rpc('send_tournament_notification', tid, 'announcement', null, 'Lunch break');
    const job = await claim();
    await rpc('finish_participant_push_job', job.id, 'expired');
    await drain();
    await as(alice);
    assert.equal((await rpc('get_my_notification_settings', endpoint('tablet'))).device, 'expired');
    await assert.rejects(db.query('select * from public.claim_participant_push_job()'), /permission denied/);
    await assert.rejects(rpc('send_tournament_notification', tid, 'announcement', null, 'spam'), /authorized/);

    await as(director);
    await rpc('update_tournament_listing', tid, JSON.stringify({ canceled: true }));
    await assert.rejects(rpc('send_tournament_notification', tid, 'announcement', null, 'late'), /no longer active/);
  } finally { await db.close(); }
});

for (const idType of ['text', 'uuid']) test(`race targets follow bracket side and pinned matches in notifications and public brackets (${idType} ids)`, async () => {
  const env = await setup(idType); const { db, as, rpc, admin } = env;
  try {
    const code = await open(env, { requiresApproval: false });
    await join(env, alice, code, 'Alice');
    await rpc('save_account_push_subscription', endpoint('phone'), KEY, AUTH);
    await join(env, bob, code, 'Bob');
    const [a, b] = (await entries(env)).map((row) => row.playerId);
    await admin(`create table public.tdtv_broadcast_directory (broadcast_id uuid, status text)`);
    await admin(`alter table public.tdtv_broadcasts add column broadcast_id uuid, add column owner_id uuid`);
    await db.exec(await readFile(new URL('../migrations/20261231010000_match_race_targets.sql', import.meta.url), 'utf8'));
    const update = (path, value) => admin(
      `update public.tournaments set sync_snapshot=jsonb_set(sync_snapshot,'{${path}}',$1::jsonb) where id='${tid}'`,
      [JSON.stringify(value)]);
    const drain = async () => {
      const jobs = [];
      for (;;) {
        const job = (await admin('select * from public.claim_participant_push_job()'))[0];
        if (!job) return jobs;
        jobs.push(job);
        await rpc('finish_participant_push_job', job.id, 'accepted');
      }
    };
    await update('format', 'DOUBLE_ELIMINATION');
    await update('winnersRaceTo', 3);
    await update('losersRaceTo', 2);
    await update('players', [{ id: a, displayName: 'Alice Player' }, { id: b, displayName: 'Michael Davis' }]);
    const match = { id: 'm1', stage: 'LOSERS', state: 'PENDING', round: 1, slot: 0, entrants: [a, b] };
    await update('matches', [match, { ...match, id: 'm2', stage: 'WINNERS', entrants: [], raceTo: 7 }]);
    await update('status', 'ACTIVE');
    await drain();
    await update('tableAssignments', { 4: 'm1' });
    const [assigned] = await drain();
    assert.equal(assigned.body, 'Table 4 against Michael Davis. Race to 2.');

    await as(null);
    const bracket = await rpc('get_public_tournament_bracket', code);
    assert.deepEqual(bracket.matches.map((row) => row.raceTo), [2, 7]);
  } finally { await db.close(); }
});