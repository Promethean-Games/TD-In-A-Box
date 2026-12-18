import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const directorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const adminId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const viewerId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const broadcastId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const requestId = 'request-tdiab-test-001';

test('moderation authorization and audit append are trusted and atomic', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function public.is_platform_admin_user() returns boolean language sql stable as $$
        select coalesce(current_setting('test.is_platform_admin', true), 'false') = 'true'
      $$;
      create function public.can_manage_tdtv_broadcasts() returns boolean language sql stable as $$
        select false
      $$;
      create table public.channels (id text primary key);
      create table public.tdtv_broadcasts (
        broadcast_id uuid primary key,
        owner_id uuid not null,
        tournament_id text not null,
        channel_id text not null unique,
        title text not null,
        status text not null,
        ended_at timestamptz,
        updated_at timestamptz not null default now()
      );
      create table public.tdtv_broadcast_directory (
        broadcast_id uuid not null,
        channel_id text primary key,
        status text not null,
        ended_at timestamptz,
        updated_at timestamptz not null default now()
      );
      insert into auth.users values
        ('${directorId}'), ('${adminId}'), ('${viewerId}');
      insert into public.tdtv_broadcasts (
        broadcast_id, owner_id, tournament_id, channel_id, title, status
      ) values (
        '${broadcastId}', '${directorId}', 'tournament-1', 'channel-1', 'Test broadcast', 'LIVE'
      );
      insert into public.tdtv_broadcast_directory (broadcast_id, channel_id, status)
      values ('${broadcastId}', 'channel-1', 'LIVE');
      grant usage on schema public, auth to anon, authenticated;
    `);

    await db.exec(await readFile(new URL('../migrations/20261218010000_tdtv_broadcast_moderation.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261218040000_platform_admin_audit.sql', import.meta.url), 'utf8'));

    await db.exec(`
      set role authenticated;
      select set_config('request.jwt.claim.sub', '${directorId}', false);
      select set_config('test.is_platform_admin', 'false', false);
    `);
    await assert.rejects(
      db.query('select * from public.admin_list_tdtv_moderation()'),
      /Trusted platform administrator required/
    );
    await assert.rejects(
      db.query('insert into public.platform_admin_audit_events (event_category, action, entity_type) values ($1,$2,$3)',
        ['system', 'forged', 'platform']),
      /permission denied/
    );
    assert.equal(
      (await db.query(`select has_function_privilege(
        'authenticated',
        'public.append_platform_admin_audit_event(text,text,text,text,text,text,jsonb,jsonb)',
        'EXECUTE'
      ) as allowed`)).rows[0].allowed,
      false
    );
    await assert.rejects(
      db.query(
        'select public.admin_moderate_tdtv_broadcast($1, $2, $3)',
        [broadcastId, 'TERMINATE', 'Unauthorized director attempt']
      ),
      /Trusted platform administrator required/
    );
    assert.equal(
      (await db.query('select count(*)::int as count from public.platform_admin_audit_events')).rows[0].count,
      0
    );

    await db.exec(`
      select set_config('request.jwt.claim.sub', '${viewerId}', false);
      select set_config('test.is_platform_admin', 'false', false);
    `);
    await assert.rejects(
      db.query('select * from public.admin_list_tdtv_moderation()'),
      /Trusted platform administrator required/
    );
    await assert.rejects(
      db.query(
        'select public.admin_moderate_tdtv_broadcast($1, $2, $3)',
        [broadcastId, 'TERMINATE', 'Unauthorized viewer attempt']
      ),
      /Trusted platform administrator required/
    );
    assert.equal(
      (await db.query('select count(*)::int as count from public.platform_admin_audit_events')).rows[0].count,
      0
    );

    await db.exec(`
      reset role;
      set role authenticated;
      select set_config('request.jwt.claim.sub', '${adminId}', false);
      select set_config('test.is_platform_admin', 'true', false);
      select set_config('request.headers', '{"x-request-id":"${requestId}"}', false);
    `);
    await db.query(
      'select public.admin_moderate_tdtv_broadcast($1, $2, $3)',
      [broadcastId, 'TERMINATE', 'Terms of Service violation: confirmed test incident']
    );

    await assert.rejects(
      db.query('update public.platform_admin_audit_events set reason = $1', ['changed']),
      /permission denied/
    );
    await assert.rejects(
      db.query('delete from public.platform_admin_audit_events'),
      /permission denied/
    );
    await db.exec('reset role');
    const auditRows = await db.query(
      'select request_id, actor_id, action, outcome, reason, previous_values, new_values from public.platform_admin_audit_events'
    );
    assert.equal(auditRows.rows.length, 1);
    assert.equal(auditRows.rows[0].request_id, requestId);
    assert.equal(auditRows.rows[0].actor_id, adminId);
    assert.equal(auditRows.rows[0].action, 'TERMINATE');
    assert.equal(auditRows.rows[0].outcome, 'success');
    assert.match(auditRows.rows[0].reason, /confirmed test incident/);
    assert.equal(auditRows.rows[0].previous_values.state.broadcast_status, 'LIVE');
    assert.equal(auditRows.rows[0].new_values.state.broadcast_status, 'ENDED');
    assert.equal(
      (await db.query('select status from public.tdtv_broadcasts where broadcast_id = $1', [broadcastId])).rows[0].status,
      'ENDED'
    );

    await db.exec(`
      reset role;
      insert into public.tdtv_broadcasts (
        broadcast_id, owner_id, tournament_id, channel_id, title, status
      ) values (
        'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '${directorId}', 'tournament-2',
        'channel-2', 'Atomic rollback test', 'LIVE'
      );
      insert into public.tdtv_broadcast_directory (broadcast_id, channel_id, status)
        values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'channel-2', 'LIVE');
      alter table public.platform_admin_audit_events
        add constraint fixture_reject_interrupt check (action <> 'INTERRUPT');
      set role authenticated;
      select set_config('request.jwt.claim.sub', '${adminId}', false);
      select set_config('test.is_platform_admin', 'true', false);
    `);
    await assert.rejects(
      db.query(
        'select public.admin_moderate_tdtv_broadcast($1, $2, $3)',
        ['dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'INTERRUPT', 'Atomic rollback fixture']
      ),
      /fixture_reject_interrupt/
    );
    await db.exec('reset role');
    assert.equal(
      (await db.query(
        "select status from public.tdtv_broadcasts where broadcast_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'"
      )).rows[0].status,
      'LIVE'
    );
    assert.equal(
      (await db.query("select count(*)::int as count from public.tdtv_moderation_audit where channel_id = 'channel-2'")).rows[0].count,
      0
    );
    await db.exec('reset role; alter table public.platform_admin_audit_events drop constraint fixture_reject_interrupt');

    await assert.rejects(
      db.query(
        'select public.admin_moderate_tdtv_broadcast($1, $2, $3)',
        [broadcastId, 'UNKNOWN', 'invalid test action']
      ),
      /valid action and reason/
    );
    assert.equal(
      (await db.query('select count(*)::int as count from public.platform_admin_audit_events')).rows[0].count,
      1
    );
    await assert.rejects(
      db.query('update public.platform_admin_audit_events set reason = $1', ['changed']),
      /append-only/
    );
    await assert.rejects(
      db.query('delete from public.platform_admin_audit_events'),
      /append-only/
    );
  } finally {
    await db.close();
  }
});
