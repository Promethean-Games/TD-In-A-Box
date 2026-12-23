import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('standalone go-live retries retain the existing authorized session', async () => {
  const db = new PGlite();
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const id = '11111111-1111-4111-8111-111111111111';
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function public.can_manage_tdtv_broadcasts() returns boolean language sql stable as $$
        select auth.uid() is not null and auth.uid() <> '${other}'::uuid
      $$;
      create table public.tournaments(id uuid primary key, owner_id uuid, event_type text, sync_deleted_at timestamptz);
      create table public.standalone_matches(tournament_id uuid, owner_id uuid);
      create table public.tdtv_broadcasts(broadcast_id uuid, relay_session_id uuid, owner_id uuid,
        tournament_id text, channel_id text, status text);
      insert into public.tournaments values ('${id}', '${owner}', 'STANDALONE_MATCH', null);
      insert into public.standalone_matches values ('${id}', '${owner}');
      create function public.go_live_tdtv_broadcast(p_payload jsonb)
      returns setof public.tdtv_broadcasts language plpgsql as $$
      begin
        insert into public.tdtv_broadcasts values (gen_random_uuid(), gen_random_uuid(), auth.uid(),
          p_payload->>'tournament_id', p_payload->>'channel_id', 'LIVE');
        return query select * from public.tdtv_broadcasts where tournament_id = p_payload->>'tournament_id';
      end;
      $$;
      grant usage on schema public, auth to authenticated;
    `);
    await db.exec(await readFile(new URL('../migrations/20261223040000_standalone_broadcast_initiation.sql', import.meta.url), 'utf8'));
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const payload = JSON.stringify({ tournament_id: id, channel_id: 'channel-1' });
    const start = () => db.query('select * from public.go_live_standalone_match($1::jsonb)', [payload]);
    const first = (await start()).rows[0];
    const second = (await start()).rows[0];
    assert.equal(first.broadcast_id, second.broadcast_id);
    assert.equal(first.relay_session_id, second.relay_session_id);
    await assert.rejects(db.query('select * from public.go_live_standalone_match($1::jsonb)',
      [JSON.stringify({ tournament_id: id, channel_id: 'different' })]), /different TDTV channel/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${other}', false)`);
    await assert.rejects(start(), /required TDTV entitlement/);
    await db.exec(`select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false)`);
    await assert.rejects(start(), /not found for the signed-in director/);
  } finally {
    await db.close();
  }
});
