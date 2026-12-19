import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const id = '11111111-1111-4111-8111-111111111111';
const player = '22222222-2222-4222-8222-222222222222';

test('shared tournament snapshots are atomic, versioned and owner-scoped', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function public.director_server_entitled(uuid, text) returns boolean language sql stable as $$
        select $1 = auth.uid()
      $$;
      create table public.venues (id uuid primary key);
      create table public.tournaments (
        id uuid primary key, owner_id uuid, name text not null, format text not null,
        status text not null, seeding_method text not null, table_count integer not null,
        is_template boolean not null, venue_id uuid references public.venues(id),
        entry_fee numeric not null, green_fee numeric not null, payout_positions integer not null,
        updated_at timestamptz not null default now()
      );
      create table public.tournament_players (
        id uuid primary key, tournament_id uuid references public.tournaments(id),
        display_name text not null, seed integer not null, wins integer not null,
        losses integer not null, eliminated boolean not null,
        constraint test_player_name check (display_name <> 'Invalid')
      );
      grant usage on schema public, auth to authenticated;
    `);
    await db.exec(await readFile(new URL('../migrations/20261218110000_shared_tournament_snapshots.sql', import.meta.url), 'utf8'));
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false);`);
    const snapshot = {
      id, name: 'First', format: 'SINGLE_ELIMINATION', status: 'DRAFT', seedingMethod: 'ENTERED',
      tableCount: 1, isTemplate: false, venueId: 'custom', entryFee: 0, greenFee: 0, payoutPositions: 3,
      tocSeasonId: '33333333-3333-4333-8333-333333333333', tocEventDate: '2026-12-19',
      tocPlacements: [player],
      players: [{ id: player, displayName: 'Player', seed: 1, wins: 0, losses: 0, eliminated: false }],
      matches: [{ id: 'match-1', result: null }]
    };
    const save = async (account, expected, data, deleted = false) => (await db.query(
      'select public.save_director_tournament($1::uuid, $2::uuid, $3::bigint, $4::jsonb, $5) as result',
      [account, id, expected, JSON.stringify(data), deleted]
    )).rows[0].result;
    assert.deepEqual(await save(owner, 0, snapshot), { status: 'saved', revision: 1 });
    await db.exec('reset role');
    let rows = await db.query('select name, sync_revision, sync_snapshot, venue_id from public.tournaments');
    assert.equal(rows.rows[0].name, 'First');
    assert.equal(rows.rows[0].sync_snapshot.matches[0].id, 'match-1');
    assert.equal(rows.rows[0].sync_snapshot.tocSeasonId, snapshot.tocSeasonId);
    assert.equal(rows.rows[0].sync_snapshot.tocEventDate, snapshot.tocEventDate);
    assert.deepEqual(rows.rows[0].sync_snapshot.tocPlacements, [player]);
    assert.equal(rows.rows[0].venue_id, null);
    assert.equal((await db.query('select count(*)::int as count from public.tournament_players')).rows[0].count, 1);
    await db.exec('set role authenticated');

    const changed = { ...snapshot, name: 'Changed' };
    assert.deepEqual(await save(owner, 1, changed), { status: 'saved', revision: 2 });
    const conflict = await save(owner, 1, snapshot);
    assert.equal(conflict.status, 'conflict');
    assert.equal(conflict.revision, 2);
    assert.equal(conflict.snapshot.name, 'Changed');
    await assert.rejects(save(other, 2, changed), /active director account/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${other}', false);`);
    await assert.rejects(save(other, 2, changed), /not available/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false);`);
    const invalid = { ...changed, name: 'Must roll back', players: [{ ...snapshot.players[0], displayName: 'Invalid' }] };
    await assert.rejects(save(owner, 2, invalid), /test_player_name/);
    await db.exec('reset role');
    rows = await db.query('select name, sync_revision from public.tournaments');
    assert.equal(rows.rows[0].name, 'Changed');
    assert.equal(Number(rows.rows[0].sync_revision), 2);
    assert.equal((await db.query('select display_name from public.tournament_players')).rows[0].display_name, 'Player');
    await db.exec('set role authenticated');
    assert.deepEqual(await save(owner, 2, changed, true), { status: 'saved', revision: 3 });
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as count from public.tournament_players')).rows[0].count, 0);
    assert.ok((await db.query('select sync_deleted_at from public.tournaments')).rows[0].sync_deleted_at);
  } finally {
    await db.close();
  }
});
