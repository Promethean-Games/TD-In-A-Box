import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('database registration trigger enforces each customer tier without changing existing rows', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create type public.subscription_tier as enum ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE');
      create table public.profiles (id uuid primary key, tier public.subscription_tier, status text);
      create table public.tournaments (id uuid primary key, owner_id uuid, payout_positions int);
      create table public.tournament_players (
        id uuid primary key default gen_random_uuid(), tournament_id uuid references public.tournaments(id), wins int default 0
      );
      create function public.is_platform_admin_user() returns boolean language sql as $$ select false $$;
      insert into public.profiles values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BASIC', 'ACTIVE');
      insert into public.tournaments values
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 1);
    `);
    await db.exec(await readFile(new URL('../migrations/20261218020000_venue_capacity_limits.sql', import.meta.url), 'utf8'));
    for (const [tier, limit] of [['BASIC', 16], ['PRO', 32], ['PRO_PLUS', 48], ['VENUE', 128]]) {
      await db.exec(`delete from public.tournament_players; update public.profiles set tier = '${tier}'`);
      assert.equal((await db.query(`select public.tournament_participant_limit('${tier}') as limit`)).rows[0].limit, limit);
      await db.exec(`insert into public.tournament_players (tournament_id)
        select 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid from generate_series(1, ${limit})`);
      await assert.rejects(db.exec(`insert into public.tournament_players (tournament_id)
        values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')`), /participant limit reached/);
      assert.equal((await db.query('select count(*)::int as count from public.tournament_players')).rows[0].count, limit);
    }
    await db.exec("update public.profiles set tier = 'BASIC'; update public.tournament_players set wins = 1");
    assert.equal((await db.query('select count(*)::int as count from public.tournament_players where wins = 1')).rows[0].count, 128);
  } finally {
    await db.close();
  }
});

test('snapshot saves preserve existing oversized rosters after a tier downgrade', async () => {
  const db = new PGlite();
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create type public.subscription_tier as enum ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE');
      create function public.is_platform_admin_user() returns boolean language sql as $$ select false $$;
      create function public.director_server_entitled(uuid, text) returns boolean language sql as $$ select true $$;
      create table public.profiles (id uuid primary key, tier public.subscription_tier, status text);
      create table public.venues (id uuid primary key);
      create table public.tournaments (
        id uuid primary key, owner_id uuid, name text, format text, status text, seeding_method text,
        table_count integer, is_template boolean, venue_id uuid, entry_fee numeric, green_fee numeric,
        payout_positions integer, updated_at timestamptz default now()
      );
      create table public.tournament_players (
        id uuid primary key, tournament_id uuid references public.tournaments(id), display_name text,
        seed integer, wins integer, losses integer, eliminated boolean
      );
      insert into public.profiles values ('${owner}', 'VENUE', 'ACTIVE');
      grant usage on schema public, auth to authenticated;
    `);
    await db.exec(await readFile(new URL('../migrations/20261218020000_venue_capacity_limits.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261218110000_shared_tournament_snapshots.sql', import.meta.url), 'utf8'));
    await db.exec(`alter function public.save_director_tournament(uuid, uuid, bigint, jsonb, boolean)
      rename to save_standard_director_tournament;
      create or replace function public.tournament_participant_limit(customer_tier public.subscription_tier)
      returns integer language sql immutable set search_path = public, pg_temp as $$
        select case customer_tier when 'BASIC' then 16 when 'PRO' then 32
          when 'PRO_PLUS' then 48 when 'VENUE' then 100 else 16 end
      $$`);
    await db.exec(await readFile(new URL('../migrations/20261226030000_preserve_tournament_roster_on_sync.sql', import.meta.url), 'utf8'));
    assert.equal((await db.query("select public.tournament_participant_limit('VENUE') as limit")).rows[0].limit, 128);
    await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const players = Array.from({ length: 128 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      displayName: `Player ${i + 1}`, seed: i + 1, wins: 0, losses: 0, eliminated: false
    }));
    const snapshot = {
      id, name: 'Existing', format: 'SINGLE_ELIMINATION', status: 'ACTIVE', seedingMethod: 'ENTERED',
      tableCount: 1, isTemplate: false, entryFee: 0, greenFee: 0, payoutPositions: 1, players, matches: []
    };
    const save = async (version, value) => (await db.query(
      'select public.save_standard_director_tournament($1::uuid, $2::uuid, $3::bigint, $4::jsonb, false) as result',
      [owner, id, version, JSON.stringify(value)]
    )).rows[0].result;
    assert.equal((await save(0, snapshot)).revision, 1);
    await db.exec("update public.profiles set tier = 'BASIC'");
    const scored = { ...snapshot, players: players.map((player, index) => ({ ...player, wins: index === 0 ? 1 : 0 })) };
    assert.equal((await save(1, scored)).revision, 2);
    assert.equal((await db.query('select count(*)::int as n from public.tournament_players')).rows[0].n, 128);
    assert.equal((await db.query('select wins from public.tournament_players where seed = 1')).rows[0].wins, 1);
    const extra = { ...players[0], id: '00000000-0000-4000-8000-000000000999', seed: 129 };
    await assert.rejects(save(2, { ...scored, players: [...scored.players, extra] }), /participant limit reached/);
    await assert.rejects(save(2, { ...scored, players: [...scored.players, scored.players[0]] }), /unique/);
    assert.equal((await db.query('select sync_revision from public.tournaments')).rows[0].sync_revision, 2);
    assert.equal((await db.query('select count(*)::int as n from public.tournament_players')).rows[0].n, 128);
    await db.exec("update public.profiles set tier = 'VENUE'");
    const reduced = { ...scored, players: scored.players.slice(0, 127) };
    assert.equal((await save(2, reduced)).revision, 3);
    const replacement = { ...reduced, players: [...reduced.players, extra] };
    assert.equal((await save(3, replacement)).revision, 4);
    assert.equal((await db.query('select count(*)::int as n from public.tournament_players')).rows[0].n, 128);
    assert.equal((await db.query('select count(*)::int as n from public.tournament_players where id=$1', [extra.id])).rows[0].n, 1);
  } finally {
    await db.close();
  }
});

test('snapshot migration rejects unknown function definitions without changing them', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create type public.subscription_tier as enum ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE');
      create table public.profiles (id uuid primary key, tier public.subscription_tier, status text);
      create table public.tournaments (id uuid primary key, owner_id uuid, payout_positions int);
      create table public.tournament_players (id uuid primary key, tournament_id uuid);
      create function public.is_platform_admin_user() returns boolean language sql as $$ select false $$;
      create function public.save_standard_director_tournament(uuid, uuid, bigint, jsonb, boolean)
        returns jsonb language sql as $$ select '{"unexpected":true}'::jsonb $$;
    `);
    await db.exec(await readFile(new URL('../migrations/20261218020000_venue_capacity_limits.sql', import.meta.url), 'utf8'));
    const before = (await db.query(`select pg_get_functiondef(
      'public.save_standard_director_tournament(uuid,uuid,bigint,jsonb,boolean)'::regprocedure) as definition`)).rows[0];
    const migration = await readFile(new URL('../migrations/20261226030000_preserve_tournament_roster_on_sync.sql', import.meta.url), 'utf8');
    await assert.rejects(db.exec(migration), /Unexpected standard tournament snapshot function/);
    await db.exec('rollback');
    const after = (await db.query(`select pg_get_functiondef(
      'public.save_standard_director_tournament(uuid,uuid,bigint,jsonb,boolean)'::regprocedure) as definition`)).rows[0];
    assert.deepEqual(after, before);
  } finally {
    await db.close();
  }
});
