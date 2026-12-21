import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('completed tournaments end their own directory entry and lobby writes require an admin', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function public.is_platform_admin_user() returns boolean language sql stable as $$
        select auth.uid() = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
      $$;
      create table public.tournaments (id text primary key, owner_id uuid, status text);
      create table public.tdtv_broadcasts (
        broadcast_id uuid primary key, owner_id uuid, tournament_id text, channel_id text,
        status text, ended_at timestamptz, updated_at timestamptz
      );
      create table public.tdtv_broadcast_directory (
        broadcast_id uuid, channel_id text, status text, ended_at timestamptz, updated_at timestamptz
      );
      insert into auth.users values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
      insert into public.tournaments values ('old', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'COMPLETED');
      insert into public.tdtv_broadcasts values
        ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'old', 'old-channel', 'LIVE', null, now());
      insert into public.tdtv_broadcast_directory values
        ('11111111-1111-4111-8111-111111111111', 'old-channel', 'LIVE', null, now());
      grant usage on schema public, auth to anon, authenticated;
    `);
    await db.exec(await readFile(new URL('../migrations/20261221020000_tdtv_lobby_and_completed_tournaments.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261221030000_tdtv_completed_end_screen.sql', import.meta.url), 'utf8'));
    assert.equal((await db.query("select status from public.tdtv_broadcast_directory where channel_id = 'old-channel'")).rows[0].status, 'ENDED');
    await db.exec(`
      insert into public.tournaments values ('current', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'IN_PROGRESS');
      insert into public.tdtv_broadcasts values
        ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'current', 'current-channel', 'LIVE', null, now()),
        ('33333333-3333-4333-8333-333333333333', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'current', 'other-channel', 'LIVE', null, now());
      insert into public.tdtv_broadcast_directory values
        ('22222222-2222-4222-8222-222222222222', 'current-channel', 'LIVE', null, now()),
        ('33333333-3333-4333-8333-333333333333', 'other-channel', 'LIVE', null, now());
      update public.tournaments set status = 'COMPLETED' where id = 'current';
    `);
    assert.deepEqual((await db.query("select channel_id, status from public.tdtv_broadcast_directory where channel_id in ('current-channel', 'other-channel') order by channel_id")).rows,
      [{ channel_id: 'current-channel', status: 'ENDED' }, { channel_id: 'other-channel', status: 'LIVE' }]);
    await assert.rejects(db.exec("update public.tdtv_broadcasts set status = 'LIVE' where channel_id = 'current-channel'"), /completed tournament/);
    await db.exec("set role anon");
    assert.equal((await db.query("select public.is_tdtv_channel_tournament_completed('current-channel') as completed")).rows[0].completed, true);
    assert.equal((await db.query("select public.is_tdtv_channel_tournament_completed('other-channel') as completed")).rows[0].completed, false);
    assert.equal((await db.query('select jsonb_array_length(slides) as count from public.tdtv_lobby_config')).rows[0].count, 3);
    await assert.rejects(db.exec("update public.tdtv_lobby_config set slides = '[]'"), /permission denied/);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false)`);
    await assert.rejects(db.exec("select public.admin_save_tdtv_lobby('[]', now())"), /administrator/);
    await db.exec("select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false)");
    await assert.rejects(db.exec("select public.admin_save_tdtv_lobby('[]', now())"), /between 1 and 10/);
    const revision = (await db.query('select updated_at from public.tdtv_lobby_config')).rows[0].updated_at;
    const slides = JSON.stringify([{ id: 'custom', title: 'Welcome', body: 'Custom message' }]);
    await db.query('select public.admin_save_tdtv_lobby($1::jsonb, $2::timestamptz)', [slides, revision]);
    await assert.rejects(db.query('select public.admin_save_tdtv_lobby($1::jsonb, $2::timestamptz)', [slides, revision]), /changed/);
    assert.deepEqual((await db.query('select slides from public.tdtv_lobby_config')).rows[0].slides, JSON.parse(slides));
    await db.exec(`
      reset role;
      insert into public.tournaments values ('manually-ended', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'IN_PROGRESS');
      insert into public.tdtv_broadcasts values
        ('44444444-4444-4444-8444-444444444444', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'manually-ended', 'reused-channel', 'ENDED', now(), now());
      insert into public.tdtv_broadcast_directory values
        ('44444444-4444-4444-8444-444444444444', 'reused-channel', 'ENDED', now(), now());
      set role anon;
    `);
    assert.equal((await db.query("select public.is_tdtv_channel_tournament_completed('reused-channel') as completed")).rows[0].completed, false);
    await db.exec("reset role; update public.tournaments set status = 'COMPLETED' where id = 'manually-ended'; set role anon");
    assert.equal((await db.query("select public.is_tdtv_channel_tournament_completed('reused-channel') as completed")).rows[0].completed, true);
    await db.exec(`
      reset role;
      update public.tdtv_broadcast_directory set broadcast_id = '33333333-3333-4333-8333-333333333333', status = 'LIVE'
        where channel_id = 'reused-channel';
      set role anon;
    `);
    assert.equal((await db.query("select public.is_tdtv_channel_tournament_completed('reused-channel') as completed")).rows[0].completed, false);
  } finally {
    await db.close();
  }
});
