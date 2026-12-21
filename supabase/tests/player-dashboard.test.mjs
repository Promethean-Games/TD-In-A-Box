import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('player dashboard histories are private, linked, and track live views', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
      $$;
      create table public.tdtv_viewer_presence (
        session_id uuid primary key, broadcast_id uuid, relay_session_id uuid, user_id uuid, updated_at timestamptz
      );
      create table public.tdtv_broadcast_directory (
        broadcast_id uuid, relay_session_id uuid, channel_id text, title text, status text, heartbeat_at timestamptz
      );
      create table public.tournament_player_accounts (tournament_id text, player_id text, user_id uuid);
      create table public.tournaments (id uuid, name text, status text, updated_at timestamptz, sync_deleted_at timestamptz);
      create table public.tournament_players (id uuid, tournament_id uuid, display_name text, wins integer, losses integer);
      insert into auth.users values
        ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', now()),
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', now()),
        ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', null);
      insert into public.tdtv_broadcast_directory values
        ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'one', 'First tournament', 'LIVE', now());
      insert into public.tournaments values
        ('33333333-3333-4333-8333-333333333333', 'Open', 'COMPLETED', now(), null);
      insert into public.tournament_players values
        ('44444444-4444-4444-8444-444444444444', '33333333-3333-4333-8333-333333333333', 'Alice', 2, 1);
      insert into public.tournament_player_accounts values
        ('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
        ('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
      grant usage on schema public, auth to anon, authenticated;
    `);
    await db.exec(await readFile(new URL('../migrations/20261221040000_player_dashboard.sql', import.meta.url), 'utf8'));
    await db.exec(`
      insert into public.tdtv_viewer_presence values
        ('55555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111',
          '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', now()),
        ('66666666-6666-4666-8666-666666666666', '11111111-1111-4111-8111-111111111111',
          '22222222-2222-4222-8222-222222222222', null, now());
      set role authenticated; select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
    `);
    assert.deepEqual((await db.query('select title, is_live from public.get_my_player_watch_history()')).rows,
      [{ title: 'First tournament', is_live: true }]);
    assert.deepEqual((await db.query('select tournament_name, player_name, wins, losses from public.get_my_player_tournament_history()')).rows,
      [{ tournament_name: 'Open', player_name: 'Alice', wins: 2, losses: 1 }]);
    await assert.rejects(db.exec('select * from public.player_watch_history'), /permission denied/);
    await db.exec("select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false)");
    assert.equal((await db.query('select * from public.get_my_player_watch_history()')).rows.length, 0);
    assert.equal((await db.query('select * from public.get_my_player_tournament_history()')).rows.length, 0);
    await db.exec("select public.clear_my_player_watch_history(); select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false)");
    assert.equal((await db.query('select * from public.get_my_player_tournament_history()')).rows.length, 0);
    await db.exec("reset role; update public.tdtv_broadcast_directory set broadcast_id = '77777777-7777-4777-8777-777777777777'; set role authenticated; select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false)");
    assert.equal((await db.query('select is_live from public.get_my_player_watch_history()')).rows[0].is_live, false);
    await db.exec("select public.clear_my_player_watch_history()");
    assert.equal((await db.query('select * from public.get_my_player_watch_history()')).rows.length, 0);
    await db.exec(`
      reset role;
      insert into public.tdtv_broadcast_directory
        select md5('broadcast-' || n)::uuid, md5('relay-' || n)::uuid,
          'channel-' || n, 'Stream ' || n, 'LIVE', now()
        from generate_series(1, 51) n;
      insert into public.tdtv_viewer_presence
        select md5('session-' || n)::uuid, md5('broadcast-' || n)::uuid, md5('relay-' || n)::uuid,
          'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, now() + n * interval '1 second'
        from generate_series(1, 51) n;
      set role authenticated;
    `);
    assert.equal((await db.query('select * from public.get_my_player_watch_history()')).rows.length, 50);
    await db.exec('set role anon');
    await assert.rejects(db.exec('select * from public.get_my_player_watch_history()'), /permission denied/);
  } finally { await db.close(); }
});
