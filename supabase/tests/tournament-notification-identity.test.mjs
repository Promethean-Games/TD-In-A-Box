import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('notification credentials are private, player-specific, owner-authorized and revocable', async () => {
  const db = new PGlite();
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const tournament = '11111111-1111-4111-8111-111111111111';
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.tournaments(id uuid primary key, owner_id uuid, status text,
        is_template boolean, sync_deleted_at timestamptz, sync_snapshot jsonb);
      create function public.director_server_entitled(uuid,text) returns boolean language sql as $$ select true $$;
      insert into public.tournaments values
        ('${tournament}','${owner}','ACTIVE',false,null,
          '{"name":"Test tournament","status":"ACTIVE","venueName":"Test hall","gameFormat":"9 Ball",
            "format":"MODIFIED_ELIMINATION","winnersRaceTo":4,"losersRaceTo":2,"raceShiftStartRound":3,
            "winnersRaceToAfterShift":3,"losersRaceToAfterShift":1,
            "players":[{"id":"player-1","displayName":"Alice"},{"id":"player-2","displayName":"Bob"}],
            "matches":[{"id":"match-1","state":"READY","round":3,"stage":"LOSERS","entrants":["player-1","player-2"]}],
            "tableAssignments":{"3":"match-1"}}');
    `);
    await db.exec(await readFile(new URL('../migrations/20261227020000_tournament_notification_identity.sql', import.meta.url), 'utf8'));
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${other}',false)`);
    await assert.rejects(db.exec(`select public.issue_tournament_notification_credential('${tournament}','player-1')`), /owned tournament/);
    await assert.rejects(db.exec(`select public.revoke_tournament_notification_credential('${tournament}','player-1')`), /authorized/);
    await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
    await assert.rejects(db.exec(`select public.issue_tournament_notification_credential('${tournament}','not-registered')`), /registered player/);
    await assert.rejects(db.exec('select * from public.tournament_notification_credentials'), /permission denied/);
    const first = (await db.query(`select public.issue_tournament_notification_credential('${tournament}','player-1') as token`)).rows[0].token;
    const second = (await db.query(`select public.issue_tournament_notification_credential('${tournament}','player-1') as token`)).rows[0].token;
    assert.match(first, /^[0-9a-f]{64}$/);
    assert.notEqual(first, second);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select public.get_tournament_notification_status($1)', [first]), /invalid or expired/);
    const status = (await db.query('select public.get_tournament_notification_status($1) as value', [second])).rows[0].value;
    assert.equal(status.playerName, 'Alice');
    assert.deepEqual(status.match, { id: 'match-1', state: 'READY', table: '3', opponent: 'Bob', round: 3, stage: 'LOSERS' });
    assert.equal(status.raceSettings.losersRaceToAfterShift, 1);
    await assert.rejects(db.query('select public.get_tournament_notification_status($1)', ['bad']), /invalid or expired/);
    await assert.rejects(db.query('select public.acknowledge_tournament_notification($1,$2,$3)', [first, 'match-1', '3']), /invalid or expired/);
    await db.query('select public.acknowledge_tournament_notification($1,$2,$3)', [second, 'match-1', '3']);
    await db.query('select public.acknowledge_tournament_notification($1,$2,$3)', [second, 'match-1', '3']);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.tournament_notification_acknowledgments')).rows[0].n, 1);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${other}',false)`);
    await assert.rejects(db.query(`select * from public.list_tournament_notification_acknowledgments('${tournament}')`), /authorized/);
    await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false)`);
    assert.equal((await db.query(`select * from public.list_tournament_notification_acknowledgments('${tournament}')`)).rows.length, 1);
    await db.exec('reset role');
    await db.exec(`update public.tournaments set sync_snapshot =
      jsonb_set(sync_snapshot, '{tableAssignments}', '{"5":"match-1"}') where id='${tournament}'`);
    const moved = (await db.query('select public.get_tournament_notification_status($1) as value', [second])).rows[0].value;
    assert.equal(moved.match.table, '5');
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false)`);
    assert.equal((await db.query(`select * from public.list_tournament_notification_acknowledgments('${tournament}')`)).rows.length, 0);
    await db.exec('reset role');
    await assert.rejects(db.query('select public.acknowledge_tournament_notification($1,$2,$3)', [second, 'match-1', '3']), /assignment changed/);
    await db.query('select public.acknowledge_tournament_notification($1,$2,$3)', [second, 'match-1', '5']);
    await db.exec(`update public.tournaments set sync_snapshot =
      jsonb_set(sync_snapshot, '{status}', '"COMPLETED"') where id='${tournament}'`);
    const completed = (await db.query('select public.get_tournament_notification_status($1) as value', [second])).rows[0].value;
    assert.equal(completed.match, null);
    await db.exec(`update public.tournament_notification_credentials set created_at=now()-interval '2 days',
      expires_at=now()-interval '1 day' where revoked_at is null`);
    await assert.rejects(db.query('select public.get_tournament_notification_status($1)', [second]), /invalid or expired/);
    let rows = (await db.query(`select encode(credential_hash,'hex') as hash, revoked_at from public.tournament_notification_credentials order by created_at, credential_hash`)).rows;
    assert.equal(rows.length, 2);
    assert.equal(rows.filter(row => row.revoked_at === null).length, 1);
    assert.ok(rows.every(row => row.hash !== first && row.hash !== second));
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false);
      select public.revoke_tournament_notification_credential('${tournament}','player-1'); reset role`);
    await assert.rejects(db.query('select public.get_tournament_notification_status($1)', [second]), /invalid or expired/);
    rows = (await db.query('select revoked_at from public.tournament_notification_credentials')).rows;
    assert.ok(rows.every(row => row.revoked_at !== null));
    await db.exec(`update public.tournaments set status='COMPLETED' where id='${tournament}'; set role authenticated`);
    await assert.rejects(db.exec(`select public.issue_tournament_notification_credential('${tournament}','player-1')`), /active owned tournament/);
  } finally { await db.close(); }
});
