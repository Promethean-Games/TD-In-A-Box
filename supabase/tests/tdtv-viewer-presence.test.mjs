import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('viewer presence counts active sessions and protects signed-in identities', async () => {
  const db = new PGlite();
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const admin = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const viewer = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const broadcast = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const relay = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const guestSession = '11111111-1111-4111-8111-111111111111';
  const viewerSession = '22222222-2222-4222-8222-222222222222';
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
      $$;
      create function public.is_platform_admin_user() returns boolean language sql stable as $$
        select coalesce(auth.uid() = '${admin}'::uuid, false)
      $$;
      create table public.profiles (id uuid, name text, username text);
      create table public.viewer_profiles (user_id uuid, first_name text, last_name text);
      create table public.tdtv_broadcasts (broadcast_id uuid, owner_id uuid);
      create table public.tdtv_broadcast_directory (
        broadcast_id uuid, relay_session_id uuid, status text, channel_number text, title text
      );
      insert into auth.users values ('${owner}', 'owner@example.invalid'),
        ('${admin}', 'admin@example.invalid'), ('${viewer}', 'viewer@example.invalid');
      insert into public.profiles values ('${viewer}', 'Fallback', 'viewer');
      insert into public.viewer_profiles values ('${viewer}', 'First', 'Last');
      insert into public.tdtv_broadcasts values ('${broadcast}', '${owner}');
      insert into public.tdtv_broadcast_directory values ('${broadcast}', '${relay}', 'LIVE', '12', 'Test');
      grant usage on schema public, auth to anon, authenticated;
    `);
    await db.exec(await readFile(new URL('../migrations/20261220120000_tdtv_viewer_presence.sql', import.meta.url), 'utf8'));
    await db.exec(`set role anon;
      select public.report_tdtv_viewer_presence('${guestSession}', '${broadcast}', '${relay}', true);
      reset role;
      set role authenticated;
      select set_config('request.jwt.claim.sub', '${viewer}', false);
      select public.report_tdtv_viewer_presence('${viewerSession}', '${broadcast}', '${relay}', true);`);
    await assert.rejects(db.exec('select * from public.admin_tdtv_viewers()'), /administrator required/);
    await assert.rejects(db.exec(`select public.tdtv_broadcast_viewer_count('${broadcast}')`), /owner or trusted/);
    await assert.rejects(db.exec('select * from public.tdtv_viewer_presence'), /permission denied/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false)`);
    assert.equal((await db.query(`select public.tdtv_broadcast_viewer_count('${broadcast}') as count`)).rows[0].count, 2);
    await db.exec(`select set_config('request.jwt.claim.sub', '${admin}', false)`);
    const rows = (await db.query('select * from public.admin_tdtv_viewers()')).rows;
    assert.equal(rows.length, 2);
    assert.equal(rows.find((row) => row.user_id === viewer).display_name, 'First Last');
    assert.equal(rows.find((row) => row.user_id === null).email, null);

    await db.exec(`reset role;
      update public.tdtv_viewer_presence set updated_at = now() - interval '91 seconds' where session_id = '${guestSession}';
      set role authenticated;
      select set_config('request.jwt.claim.sub', '${admin}', false);`);
    assert.equal((await db.query('select * from public.admin_tdtv_viewers()')).rows.length, 1);
    await db.exec(`select public.report_tdtv_viewer_presence('${viewerSession}', '${broadcast}', '${relay}', false)`);
    assert.equal((await db.query('select * from public.admin_tdtv_viewers()')).rows.length, 0);
    await db.exec(`reset role;
      update public.tdtv_broadcast_directory set relay_session_id = gen_random_uuid();
      set role anon;`);
    await assert.rejects(db.exec(`select public.report_tdtv_viewer_presence('${guestSession}', '${broadcast}', '${relay}', true)`), /not live/);
  } finally {
    await db.close();
  }
});
