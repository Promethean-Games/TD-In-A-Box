import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { buildReleaseSql, migrations } from '../release/prepare-standalone-production.mjs';

test('production-shaped release is atomic and preserves standard and standalone workflows', async () => {
  const db = new PGlite();
  const admin = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema storage; create schema supabase_migrations;
      create table supabase_migrations.schema_migrations(version text primary key, statements text[], name text);
      create table auth.users (id uuid primary key, email text not null, email_confirmed_at timestamptz,
        banned_until timestamptz, raw_user_meta_data jsonb not null default '{}'::jsonb,
        raw_app_meta_data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now());
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
      create function storage.foldername(text) returns text[] language sql immutable as $$ select string_to_array($1, '/') $$;
      create publication supabase_realtime;
      grant usage on schema public, auth to anon, authenticated, service_role;
    `);
    const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    await db.exec(schema.replace('create extension if not exists pgcrypto;', ''));
    await db.exec(`insert into auth.users(id,email,email_confirmed_at) values
      ('${admin}','info@promethean-games.com',now()), ('${owner}','director@example.invalid',now())`);
    const dir = new URL('../migrations/', import.meta.url);
    for (const name of (await readdir(dir)).filter((name) => name.endsWith('.sql') && name <= '20261221040000_z').sort()) {
      await db.exec(await readFile(new URL(name, dir), 'utf8'));
    }
    await db.exec(`
      insert into public.profiles(id,name,email,role,tier,status,verified)
      values ('${owner}','Director','director@example.invalid','TD','PRO_PLUS','ACTIVE',true)
      on conflict (id) do update set role='TD',tier='PRO_PLUS',status='ACTIVE';
      drop trigger end_completed_tournament_broadcast on public.tournaments;
      drop trigger reject_completed_tournament_broadcast on public.tdtv_broadcasts;
      drop function public.reject_completed_tournament_broadcast();
    `);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${admin}',false)`);
    assert.equal((await db.query('select public.is_platform_admin_user() as value')).rows[0].value, true);
    await db.exec('reset role');
    let release = await buildReleaseSql();
    // The local fixture has the same object shapes but different historical bodies.
    for (const [signature, productionHash] of [
      ['public.get_tdtv_broadcast_directory()', 'bddc8dc21bca35a37f77cd92c32d64c0'],
      ['public.end_completed_tournament_broadcast()', '7046f29c5208e40eb8493005c2f0af07'],
      ['public.save_director_tournament(uuid,uuid,bigint,jsonb,boolean)', 'd753635a34f0e9b6829946b3c454c3e7'],
      ['public.is_platform_admin_user()', 'fc719a7828cb39e1775d8ed4899f4c5f'],
      ['public.director_server_entitled(uuid,text)', '0f88ea12c374020d66a447a8e73b2f65'],
      ['public.go_live_tdtv_broadcast(jsonb)', '060421cfc0910975317236d61f8e9d99']
    ]) {
      const actual = (await db.query('select md5(pg_get_functiondef($1::regprocedure)) as hash', [signature])).rows[0].hash;
      release = release.replace(productionHash, actual);
    }
    const failingRelease = release.replace(
      'insert into supabase_migrations.schema_migrations(version, name) values',
      () => "do $$ begin raise exception 'Injected release failure'; end $$;\ninsert into supabase_migrations.schema_migrations(version, name) values"
    );
    assert.notEqual(failingRelease, release);
    await assert.rejects(db.exec(failingRelease), /Injected release failure/);
    await db.exec('rollback');
    assert.equal((await db.query("select to_regclass('public.standalone_matches') as value")).rows[0].value, null);
    assert.equal((await db.query('select count(*)::int as count from supabase_migrations.schema_migrations')).rows[0].count, 0);
    await db.exec(release);
    assert.deepEqual((await db.query('select version from supabase_migrations.schema_migrations order by version')).rows.map((row) => row.version),
      migrations.map((name) => name.slice(0, 14)).sort());
    await assert.rejects(db.exec(release), /already exist/);
    await db.exec('rollback');
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${admin}',false)`);
    assert.equal((await db.query('select public.is_platform_admin_user() as value')).rows[0].value, true);
    await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
    const id = randomUUID();
    const playerIds = [randomUUID(), randomUUID()];
    const matchId = randomUUID();
    const details = {
      title: '', venue: 'Hall', city: 'Kyle', state: 'TX', scheduledStart: '2099-01-01T12:00:00Z',
      gameType: '9-Ball', payout: 'private payout', breakFormat: 'WINNER', openingBreaker: 0,
      players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 1 }, { name: 'Bob', comment: '', raceTo: 2 }]
    };
    const snapshot = {
      id, name: 'Alice vs. Bob', eventType: 'STANDALONE_MATCH', format: 'SINGLE_ELIMINATION',
      status: 'READY', seedingMethod: 'ENTERED', tableCount: 1, isTemplate: false, bracketGenerated: true,
      venueId: null, entryFee: 0, greenFee: 0, payoutPositions: 1, result: null,
      players: playerIds.map((playerId, i) => ({ id: playerId, displayName: details.players[i].name,
        seed: i + 1, wins: 0, losses: 0, eliminated: false })),
      matches: [{ id: matchId, round: 1, slot: 0, entrants: playerIds,
        winnerId: null, loserId: null, state: 'PENDING', result: null }],
      tableAssignments: { '1': matchId }, standaloneDetails: details
    };
    const saved = (await db.query('select public.save_director_tournament($1,$2,0,$3::jsonb,false) as value',
      [owner, id, JSON.stringify(snapshot)])).rows[0].value;
    assert.equal(saved.status, 'saved');
    const standardId = randomUUID();
    const standard = { ...snapshot, id: standardId, eventType: 'STANDARD',
      players: snapshot.players.map((player) => ({ ...player, id: randomUUID() })) };
    delete standard.standaloneDetails;
    standard.matches = [{ ...snapshot.matches[0], entrants: standard.players.map((player) => player.id) }];
    assert.equal((await db.query('select public.save_director_tournament($1,$2,0,$3::jsonb,false) as value',
      [owner, standardId, JSON.stringify(standard)])).rows[0].value.status, 'saved');
    await db.query('select public.set_tdtv_event_schedule($1,$2,true)', [id, details.scheduledStart]);
    await db.exec('reset role; set role anon');
    const guide = (await db.query('select * from public.get_tdtv_event_schedule()')).rows;
    assert.equal(guide.some((row) => row.tournament_id === id), true);
    assert.ok(!JSON.stringify(guide).includes(details.payout));
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false)`);
    const payload = { tournament_id: id, channel_id: 'test-channel', channel_number: '17',
      title: 'Alice vs. Bob', venue_name: 'Hall', format: '9-Ball', time_zone: 'UTC',
      scheduled_start_at: details.scheduledStart, public_info: {} };
    const live = (await db.query('select * from public.go_live_standalone_match($1::jsonb)', [JSON.stringify(payload)])).rows[0];
    assert.equal(live.status, 'LIVE');
    const score = (await db.query('select public.mutate_standalone_match($1,$2,1,$3::jsonb) as value',
      [id, randomUUID(), JSON.stringify({ action: 'SCORE', player: 0, delta: 1 })])).rows[0].value;
    const final = (await db.query('select public.mutate_standalone_match($1,$2,$3,$4::jsonb) as value',
      [id, randomUUID(), score.version, JSON.stringify({ action: 'CONFIRM_WINNER' })])).rows[0].value;
    assert.equal(final.score.winner, 0);
    const after = (await db.query('select * from public.get_my_tdtv_broadcasts()')).rows.find((row) => row.broadcast_id === live.broadcast_id);
    assert.equal(after.status, 'LIVE');
    const ended = await db.query(`select * from public.update_tdtv_broadcast_session($1,$2,$3,'ENDED',
      (select updated_at from public.get_my_tdtv_broadcasts() where broadcast_id=$1))`,
    [live.broadcast_id, live.relay_session_id, live.channel_id]);
    assert.equal(ended.rows[0].status, 'ENDED');
  } finally { await db.close(); }
});
