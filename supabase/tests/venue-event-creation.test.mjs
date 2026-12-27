import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('venue event creation is authorized, atomic, and preserves existing ownership', async () => {
  const db = new PGlite();
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const venue = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const standard = '11111111-1111-4111-8111-111111111111';
  const standalone = '22222222-2222-4222-8222-222222222222';
  const independent = '33333333-3333-4333-8333-333333333333';
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.tournaments(id uuid primary key, owner_id uuid, event_type text);
      create table public.venue_advertising_events(tournament_id text primary key, venue_id uuid, manager_id uuid);
      create function public.venue_advertising_manager(v uuid, u uuid) returns boolean language sql as $$
        select v = '${venue}'::uuid and u = '${owner}'::uuid
      $$;
      create function public.assign_venue_advertising_event(id text, v uuid) returns void language sql as $$
        insert into public.venue_advertising_events values (id, v, auth.uid())
      $$;
      create function public.save_director_tournament(u uuid, id uuid, revision bigint, snapshot jsonb, deleted boolean)
      returns jsonb language plpgsql as $$
      begin
        if exists (select 1 from public.tournaments t where t.id = save_director_tournament.id) then
          return jsonb_build_object('status', 'conflict', 'revision', 1);
        end if;
        insert into public.tournaments values (id, u, snapshot->>'eventType');
        return jsonb_build_object('status', 'saved', 'revision', 1);
      end;
      $$;
      grant usage on schema public, auth to authenticated;
    `);
    await db.exec(await readFile(new URL('../migrations/20261226090000_venue_event_creation.sql', import.meta.url), 'utf8'));
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const save = (id, kind, v) => db.query(
      'select public.save_director_tournament_with_venue($1,$2,0,$3::jsonb,false,$4) as result',
      [owner, id, JSON.stringify({ eventType: kind }), v]);
    await assert.rejects(save(standard, 'STANDARD', other), /authorized Venue manager/);
    await save(standard, 'STANDARD', venue);
    await save(standalone, 'STANDALONE_MATCH', venue);
    await save(independent, 'STANDARD', null);
    assert.equal((await save(standard, 'STANDARD', other)).rows[0].result.status, 'conflict');
    await db.exec('reset role');
    const events = (await db.query('select tournament_id, venue_id from public.venue_advertising_events order by tournament_id')).rows;
    assert.deepEqual(events, [
      { tournament_id: standard, venue_id: venue }, { tournament_id: standalone, venue_id: venue }
    ]);
  } finally { await db.close(); }
});
