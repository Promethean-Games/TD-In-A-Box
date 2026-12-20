import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('public bracket is scoped to the current broadcast and excludes private snapshot fields', async () => {
  const db = new PGlite();
  const broadcast = '11111111-1111-4111-8111-111111111111';
  const tournament = '22222222-2222-4222-8222-222222222222';
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  try {
    await db.exec(`
      create role anon; create role authenticated;
      grant usage on schema public to anon, authenticated;
      create table public.tdtv_broadcast_directory (broadcast_id uuid, status text);
      create table public.tdtv_broadcasts (broadcast_id uuid, owner_id uuid, tournament_id text, status text);
      create table public.tournaments (id uuid, owner_id uuid, name text, sync_snapshot jsonb, sync_deleted_at timestamptz);
    `);
    await db.exec(await readFile(new URL('../migrations/20261220070000_tdtv_public_bracket.sql', import.meta.url), 'utf8'));
    const snapshot = {
      name: 'Open', bracketGenerated: true, entryFee: 200, privateNotes: 'secret',
      players: [{ id: 'one', displayName: 'Alice', universalProfileId: 'private' }],
      matches: [{ id: 'm1', stage: 'SINGLE', round: 1, slot: 0, entrants: ['one'],
        winnerId: 'one', state: 'BYE', result: { score: '', private: 'secret' }, sourceDependencies: ['private'] }]
    };
    await db.query(`insert into public.tournaments values ($1, $2, 'Open', $3::jsonb, null)`,
      [tournament, owner, JSON.stringify(snapshot)]);
    await db.query(`insert into public.tdtv_broadcasts values ($1, $2, $3, 'LIVE')`, [broadcast, owner, tournament]);
    await db.query(`insert into public.tdtv_broadcast_directory values ($1, 'LIVE')`, [broadcast]);
    await db.exec('set role anon');
    const get = async () => (await db.query('select public.get_tdtv_public_bracket($1) as bracket', [broadcast])).rows[0].bracket;
    assert.deepEqual(await get(), {
      name: 'Open', bracketGenerated: true, players: [{ id: 'one', displayName: 'Alice' }],
      matches: [{ id: 'm1', stage: 'SINGLE', round: 1, slot: 0, entrants: ['one'],
        winnerId: 'one', state: 'BYE', score: '' }]
    });
    await assert.rejects(db.exec('select sync_snapshot from public.tournaments'), /permission denied/);
    await db.exec(`reset role; update public.tdtv_broadcasts set owner_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; set role anon`);
    assert.equal(await get(), null);
    await db.exec(`reset role; update public.tdtv_broadcasts set owner_id = '${owner}'; update public.tournaments set sync_deleted_at = now(); set role anon`);
    assert.equal(await get(), null);
    await db.exec(`reset role; update public.tournaments set sync_deleted_at = null; update public.tdtv_broadcast_directory set status = 'ENDED'; set role anon`);
    assert.equal(await get(), null);
    await db.exec(`reset role; delete from public.tdtv_broadcast_directory; set role anon`);
    assert.equal(await get(), null);
  } finally {
    await db.close();
  }
});
