import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('public directory exposes only fresh camera presence for the matching broadcast owner', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create table public.tournaments (id text, owner_id uuid, status text, sync_deleted_at timestamptz);
      create table public.tdtv_broadcasts (
        broadcast_id uuid, owner_id uuid, tournament_id text, status text, relay_session_id uuid
      );
      create table public.tdtv_broadcast_directory (
        broadcast_id uuid, channel_id text, channel_number text, title text, venue_name text,
        format text, time_zone text, public_info jsonb, scheduled_start_at timestamptz,
        scheduled_end_at timestamptz, status text, started_at timestamptz, ended_at timestamptz,
        heartbeat_at timestamptz, updated_at timestamptz, relay_session_id uuid
      );
      create table public.tournament_camera_presence (
        owner_id uuid, tournament_id text, camera_count integer, updated_at timestamptz
      );
      revoke all on public.tournament_camera_presence from anon, authenticated;
      insert into public.tournaments values ('tournament', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ACTIVE', null);
      insert into public.tdtv_broadcasts values (
        '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'tournament', 'LIVE', '22222222-2222-4222-8222-222222222222'
      );
      insert into public.tdtv_broadcast_directory
        (broadcast_id, channel_id, status, heartbeat_at, relay_session_id)
        values ('11111111-1111-4111-8111-111111111111', 'table', 'LIVE', now(), '22222222-2222-4222-8222-222222222222');
    `);
    await db.exec(await readFile(new URL('../migrations/20261223010000_tdtv_live_camera_availability.sql', import.meta.url), 'utf8'));
    const read = async () => (await db.query('select status, camera_available from public.get_tdtv_broadcast_directory()')).rows[0];
    await db.exec('set role anon');
    assert.deepEqual(await read(), { status: 'LIVE', camera_available: false });
    await assert.rejects(db.exec('select * from public.tournament_camera_presence'), /permission denied/);
    await db.exec(`reset role;
      insert into public.tournament_camera_presence values
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'tournament', 1, now()),
        ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'tournament', 1, now() - interval '91 seconds');
      set role anon;`);
    assert.equal((await read()).camera_available, false);
    await db.exec(`reset role; update public.tournament_camera_presence set updated_at = now()
      where owner_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; set role anon;`);
    assert.equal((await read()).camera_available, true);
    await db.exec(`reset role; update public.tdtv_broadcast_directory set heartbeat_at = now() - interval '91 seconds'; set role anon;`);
    assert.equal((await read()).status, 'INTERRUPTED');
    await db.exec(`reset role; update public.tdtv_broadcast_directory set heartbeat_at = now();
      update public.tournaments set status = 'COMPLETED'; set role anon;`);
    assert.equal((await read()).camera_available, false);
    await db.exec(`reset role; update public.tournaments set status = 'ACTIVE';
      update public.tdtv_broadcasts set relay_session_id = '33333333-3333-4333-8333-333333333333'; set role anon;`);
    assert.equal((await read()).camera_available, false);
  } finally {
    await db.close();
  }
});
