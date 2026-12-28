import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('push subscriptions are private and assignments are queued once and fenced on reassignment', async () => {
  const db = new PGlite();
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const tournament = '11111111-1111-4111-8111-111111111111';
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function public.director_server_entitled(uuid,text) returns boolean language sql as $$ select true $$;
      create table public.tournaments(id uuid primary key, owner_id uuid, status text,
        is_template boolean, sync_deleted_at timestamptz, sync_snapshot jsonb);
      insert into public.tournaments values ('${tournament}', '${owner}', 'ACTIVE', false, null,
        '{"name":"Open","venueName":"Test hall","status":"ACTIVE","format":"SINGLE_ELIMINATION",
          "winnersRaceTo":3,"players":[{"id":"a","displayName":"Alice"},{"id":"b","displayName":"Bob"}],
          "matches":[{"id":"m1","state":"PENDING","round":1,"entrants":["a","b"]}],
          "tableAssignments":{}}');
    `);
    await db.exec(await readFile(new URL('../migrations/20261227020000_tournament_notification_identity.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261227030000_tournament_web_push.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261228010000_tournament_notification_roster_status.sql', import.meta.url), 'utf8'));
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false)`);
    const initial = await db.query(`select * from public.list_tournament_notification_roster('${tournament}') order by player_id`);
    assert.deepEqual(initial.rows, [
      { player_id: 'a', alert_status: 'not_enrolled' }, { player_id: 'b', alert_status: 'not_enrolled' }
    ]);
    await db.exec(`select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false)`);
    await assert.rejects(db.query(`select * from public.list_tournament_notification_roster('${tournament}')`), /authorized/);
    await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
    const token = (await db.query(`select public.issue_tournament_notification_credential('${tournament}','a') as value`)).rows[0].value;
    await db.exec('reset role; set role anon');
    await assert.rejects(db.exec('select * from public.tournament_push_subscriptions'), /permission denied/);
    const key = 'A'.repeat(87), auth = 'A'.repeat(22);
    await assert.rejects(db.query('select public.save_tournament_push_subscription($1,$2,$3,$4)',
      [token, 'https://127.0.0.1/secret', key, auth]), /Unsupported push subscription/);
    await db.query('select public.save_tournament_push_subscription($1,$2,$3,$4)',
      [token, 'https://fcm.googleapis.com/fcm/send/abc:xyz', key, auth]);
    await assert.rejects(db.query('select public.save_tournament_push_subscription($1,$2,$3,$4)',
      ['f'.repeat(64), 'https://fcm.googleapis.com/fcm/send/abc', key, auth]), /invalid or expired/);
    await db.exec('reset role');
    await db.exec(`update public.tournaments set sync_snapshot=jsonb_set(sync_snapshot,'{tableAssignments}','{"4":"m1"}')`);
    await db.exec(`update public.tournaments set sync_snapshot=jsonb_set(sync_snapshot,'{matches,0,state}','"READY"')`);
    await db.exec(`update public.tournaments set sync_snapshot=jsonb_set(sync_snapshot,'{name}','"Updated"')`);
    assert.equal((await db.query('select count(*)::int as n from public.tournament_push_queue')).rows[0].n, 1);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false)`);
    const queued = await db.query(`select * from public.list_tournament_notification_roster('${tournament}') order by player_id`);
    assert.equal(queued.rows[0].alert_status, 'queued');
    assert.equal(queued.rows[1].alert_status, 'not_enrolled');
    await db.exec('reset role');
    await db.exec('set role service_role');
    const jobs = (await db.query('select * from public.claim_tournament_push_jobs()')).rows;
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].table_number, '4');
    assert.equal(jobs[0].opponent, 'Bob');
    assert.equal(jobs[0].race, 3);
    assert.equal((await db.query('select public.tournament_push_job_is_current($1) as value', [jobs[0].id])).rows[0].value, true);
    await db.exec('reset role');
    await db.exec(`update public.tournaments set sync_snapshot=jsonb_set(sync_snapshot,'{tableAssignments}','{"5":"m1"}')`);
    assert.equal((await db.query(`select outcome from public.tournament_push_queue where id=$1`, [jobs[0].id])).rows[0].outcome, 'obsolete');
    await db.exec('set role service_role');
    assert.equal((await db.query('select public.tournament_push_job_is_current($1) as value', [jobs[0].id])).rows[0].value, false);
    const reassigned = (await db.query('select * from public.claim_tournament_push_jobs()')).rows;
    assert.equal(reassigned.length, 1);
    assert.equal(reassigned[0].table_number, '5');
    await db.query(`select public.finish_tournament_push_job($1,'expired')`, [reassigned[0].id]);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.tournament_push_subscriptions')).rows[0].n, 0);
    await db.exec('set role anon');
    await assert.rejects(db.query('select public.queue_tournament_push_test($1)', [token]), /Enable notifications/);
    await db.query('select public.save_tournament_push_subscription($1,$2,$3,$4)',
      [token, 'https://fcm.googleapis.com/fcm/send/abc', key, auth]);
    await db.query('select public.queue_tournament_push_test($1)', [token]);
    await assert.rejects(db.query('select public.queue_tournament_push_test($1)', [token]), /wait/);
    await db.query('select public.remove_tournament_push_subscription($1)', [token]);
    await assert.rejects(db.query('select public.queue_tournament_push_test($1)', [token]), /Enable notifications/);
    await db.exec(`reset role; update public.tournaments set status='READY',
      sync_snapshot=jsonb_set(sync_snapshot,'{status}','"READY"')`);
    await db.exec('set role anon');
    await db.query('select public.save_tournament_push_subscription($1,$2,$3,$4)',
      [token, 'https://fcm.googleapis.com/fcm/send/abc', key, auth]);
    await db.exec(`reset role; update public.tournaments set status='ACTIVE',
      sync_snapshot=jsonb_set(sync_snapshot,'{status}','"ACTIVE"')`);
    const active = await db.query(`select table_number from public.tournament_push_queue
      where kind='assignment' and finished_at is null`);
    assert.deepEqual(active.rows.map(row => row.table_number), ['5']);
    await db.exec('set role service_role');
    const activeJob = (await db.query('select * from public.claim_tournament_push_jobs()')).rows[0];
    await db.query(`select public.finish_tournament_push_job($1,'accepted')`, [activeJob.id]);
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false)`);
    const accepted = await db.query(`select * from public.list_tournament_notification_roster('${tournament}') where player_id='a'`);
    assert.equal(accepted.rows[0].alert_status, 'accepted');
    await db.exec('reset role; set role anon');
    await db.query('select public.acknowledge_tournament_notification($1,$2,$3)', [token, 'm1', '5']);
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false)`);
    const acknowledged = await db.query(`select * from public.list_tournament_notification_roster('${tournament}') where player_id='a'`);
    assert.equal(acknowledged.rows[0].alert_status, 'acknowledged');
  } finally { await db.close(); }
});
