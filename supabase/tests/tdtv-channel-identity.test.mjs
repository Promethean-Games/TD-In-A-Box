import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PGlite } from '@electric-sql/pglite';

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const manager = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const venue = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const migration = await readFile(new URL('../migrations/20261226050000_tdtv_channel_identity.sql', import.meta.url), 'utf8');

const fixture = `
  create role anon; create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  create table public.profiles(id uuid primary key, role text, status text, tier text, venue_ids text[]);
  insert into public.profiles values
    ('${owner}', 'TD', 'ACTIVE', 'PRO_PLUS', '{}'),
    ('${other}', 'TD', 'ACTIVE', 'PRO_PLUS', '{}'),
    ('${manager}', 'VENUE_ADMIN', 'ACTIVE', 'VENUE', array['${venue}']);
  create function public.can_manage_tdtv_broadcasts() returns boolean language sql stable as $$
    select exists(select 1 from public.profiles p where p.id = auth.uid()
      and p.status = 'ACTIVE' and p.tier in ('PRO_PLUS', 'VENUE'))
  $$;
  create function public.is_platform_admin_user() returns boolean language sql stable as $$
    select auth.uid() = '${manager}'::uuid
  $$;
  create table public.channels(id uuid primary key, number integer, owner_id uuid, owner_type text);
  create table public.tdtv_broadcasts(
    broadcast_id uuid primary key default gen_random_uuid(), owner_id uuid not null,
    tournament_id text, channel_id text, channel_number text, created_at timestamptz default now(),
    admin_assigned_channel boolean default false
  );
  create function public.publish_tdtv_broadcast(p_payload jsonb) returns jsonb language plpgsql as $$
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then raise exception 'not authorized'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then raise exception 'invalid'; end if;
    insert into public.tdtv_broadcasts(owner_id, tournament_id, channel_id, channel_number)
      values (auth.uid(), p_payload->>'tournament_id', p_payload->>'channel_id', p_payload->>'channel_number');
    return p_payload;
  end $$;
  create function public.go_live_tdtv_broadcast(p_payload jsonb) returns jsonb language plpgsql as $$
  declare channel_key text := p_payload->>'channel_id';
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then raise exception 'not authorized'; end if;
  if jsonb_typeof(p_payload) <> 'object' then raise exception 'invalid'; end if;
    return public.publish_tdtv_broadcast(p_payload);
  end $$;
  create function public.go_live_standalone_match(p_payload jsonb) returns jsonb language plpgsql as $$
  declare channel_key text := p_payload->>'channel_id';
begin
  if auth.uid() is null or not public.can_manage_tdtv_broadcasts() then raise exception 'not authorized'; end if;
  if jsonb_typeof(p_payload) <> 'object' then raise exception 'invalid'; end if;
    return public.go_live_tdtv_broadcast(p_payload);
  end $$;
  create function public.admin_assign_tdtv_broadcast(p_broadcast_id uuid, p_channel_id text,
    p_channel_number text, p_expected_updated_at timestamptz) returns void language plpgsql as $$
  declare existing public.tdtv_broadcasts%rowtype;
  begin
    if not public.is_platform_admin_user() then raise exception 'not admin'; end if;
  select b.* into existing from public.tdtv_broadcasts b where b.broadcast_id = p_broadcast_id;
    update public.tdtv_broadcasts set channel_id = p_channel_id, channel_number = p_channel_number,
      admin_assigned_channel = true where broadcast_id = p_broadcast_id;
  end $$;
  grant usage on schema public, auth to authenticated;
`;

test('registry preserves identities, validates ownership, and resolves legacy publication', async () => {
  const db = new PGlite();
  try {
    await db.exec(fixture);
    await db.exec(`insert into public.tdtv_broadcasts(owner_id, tournament_id, channel_id, channel_number)
      values ('${owner}', 'old-event', 'old-public-link', '01027');
      insert into public.channels values ('11111111-1111-4111-8111-111111111111', 17, '${venue}', 'VENUE');`);
    await db.exec(migration);
    await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const resolve = async (id = null, number = null, tournament = null) =>
      (await db.query('select public.resolve_tdtv_channel($1,$2,$3) as channel', [id, number, tournament])).rows[0].channel;
    const old = await resolve(null, null, 'old-event');
    assert.equal(old.channel_id, 'old-public-link');
    assert.equal(old.channel_number, '01027');
    assert.deepEqual(await resolve('browser-local-other-device', '1000'), old);
    await assert.rejects(resolve('old-public-link', '1028'), /permanent number/);
    await assert.rejects(resolve(null, '00'), /reserved/);
    await assert.rejects(resolve('channel-00-loop'), /reserved/);
    for (const number of [undefined, null, '']) {
      const payload = JSON.stringify({ tournament_id: `new-${number}`, channel_id: 'old-public-link', channel_number: number });
      const row = (await db.query('select public.publish_tdtv_broadcast($1::jsonb) as payload', [payload])).rows[0].payload;
      assert.equal(row.channel_id, old.channel_id);
      assert.equal(row.channel_number, old.channel_number);
    }
    const standalone = (await db.query('select public.go_live_standalone_match($1::jsonb) as payload',
      [JSON.stringify({ tournament_id: 'standalone', channel_id: 'old-public-link' })])).rows[0].payload;
    assert.equal(standalone.channel_id, old.channel_id);
    assert.equal(standalone.channel_number, old.channel_number);
    assert.equal((await db.query(`select has_function_privilege('anon',
      'public.resolve_tdtv_channel(text,text,text)', 'execute') as allowed`)).rows[0].allowed, false);
    assert.equal((await db.query(`select has_function_privilege('anon',
      'public.list_my_tdtv_channels()', 'execute') as allowed`)).rows[0].allowed, false);
    await db.exec(`update public.profiles set tier = 'BASIC' where id = '${owner}'`);
    await assert.rejects(resolve(), /required TDTV entitlement/);
    await db.exec(`update public.profiles set tier = 'PRO_PLUS' where id = '${owner}'`);
    assert.deepEqual(await resolve(), old);
    await db.exec(`select set_config('request.jwt.claim.sub', '${other}', false)`);
    await assert.rejects(resolve('old-public-link'), /another account/);
    const newLegacyBroadcast = (await db.query('select public.go_live_tdtv_broadcast($1::jsonb) as payload',
      [JSON.stringify({ tournament_id: 'fresh-legacy', channel_id: 'fresh-legacy-id' })])).rows[0].payload;
    const created = await resolve();
    assert.equal(created.channel_number, '1000');
    assert.equal(newLegacyBroadcast.channel_id, created.channel_id);
    assert.equal(newLegacyBroadcast.channel_number, created.channel_number);
    assert.deepEqual(await resolve(), created);
    await assert.rejects(db.exec(`update public.tdtv_channel_identities set channel_number = '1999' where channel_id = '${created.channel_id}'`), /permanent/);
    await assert.rejects(db.exec(`delete from public.tdtv_channel_identities where channel_id = '${created.channel_id}'`), /permanent/);
    await db.exec(`delete from public.profiles where id = '${other}';
      insert into public.profiles values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'TD', 'ACTIVE', 'PRO_PLUS', '{}');
      select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', false)`);
    await assert.rejects(resolve('conflicting-channel', '01000'), /permanently reserved/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${manager}', false)`);
    const venueChannel = await resolve();
    assert.equal(venueChannel.channel_id, '11111111-1111-4111-8111-111111111111');
    assert.equal(venueChannel.channel_number, '017');
    const broadcastId = (await db.query("select broadcast_id from public.tdtv_broadcasts where tournament_id = 'old-event'")).rows[0].broadcast_id;
    await db.query('select public.admin_assign_tdtv_broadcast($1,$2,$3,now())', [broadcastId, 'admin-channel', '077']);
    await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false)`);
    const reassigned = await resolve(null, null, 'old-event');
    assert.equal(reassigned.channel_id, 'admin-channel');
    assert.equal(reassigned.channel_number, '077');
    await assert.rejects(resolve(), /Multiple channel assignments/);
    const channelList = (await db.query('select public.list_my_tdtv_channels() as channel')).rows.map((row) => row.channel);
    assert.deepEqual(channelList.map((channel) => channel.channel_id), ['admin-channel', 'old-public-link']);
    assert.equal((await db.query("select count(*)::int as n from public.tdtv_channel_identities where channel_id = 'old-public-link'")).rows[0].n, 1);
    await db.exec(`insert into public.channels values ('22222222-2222-4222-8222-222222222222', 18, '${venue}', 'VENUE')`);
    await assert.rejects(db.exec("update public.channels set number = 19 where number = 18"), /permanent/);
    await db.exec("delete from public.channels where number = 18");
    await assert.rejects(db.exec(`insert into public.channels values
      ('33333333-3333-4333-8333-333333333333', 18, '${venue}', 'VENUE')`), /permanently reserved/);
  } finally {
    await db.close();
  }
});

test('migration rejects ambiguous historical assignments atomically', async () => {
  const db = new PGlite();
  try {
    await db.exec(fixture);
    await db.exec(`insert into public.tdtv_broadcasts(owner_id, tournament_id, channel_id, channel_number)
      values ('${owner}', 'event-a', 'channel-a', '1001'), ('${other}', 'event-b', 'channel-b', '01001')`);
    await assert.rejects(db.exec(migration), /Conflicting historical/);
    await db.exec('rollback');
    assert.equal((await db.query("select to_regclass('public.tdtv_channel_identities') as registry")).rows[0].registry, null);
    assert.equal((await db.query('select count(*)::int as n from public.tdtv_broadcasts')).rows[0].n, 2);
    await db.exec(`delete from public.tdtv_broadcasts;
      insert into public.tdtv_broadcasts(owner_id, tournament_id, channel_id, channel_number)
      values ('${owner}', 'event-a', 'same-channel', '1001'), ('${other}', 'event-b', 'same-channel', '1001')`);
    await assert.rejects(db.exec(migration), /Conflicting historical/);
    await db.exec('rollback');
    assert.equal((await db.query("select to_regclass('public.tdtv_channel_identities') as registry")).rows[0].registry, null);
  } finally {
    await db.close();
  }
});

test('migration preserves a venue channel already used by its authorized manager', async () => {
  const db = new PGlite();
  try {
    await db.exec(fixture);
    await db.exec(`insert into public.channels values ('11111111-1111-4111-8111-111111111111', 17, '${venue}', 'VENUE');
      insert into public.tdtv_broadcasts(owner_id, tournament_id, channel_id, channel_number)
      values ('${manager}', 'venue-event', '11111111-1111-4111-8111-111111111111', '017');`);
    await db.exec(migration);
    await db.exec(`select set_config('request.jwt.claim.sub', '${manager}', false)`);
    const channel = (await db.query("select public.resolve_tdtv_channel(null,null,'venue-event') as c")).rows[0].c;
    assert.equal(channel.channel_id, '11111111-1111-4111-8111-111111111111');
    assert.equal(channel.channel_number, '017');
    assert.equal(channel.channel_type, 'VENUE');
  } finally {
    await db.close();
  }
});

const databaseUrl = process.env.TDTV_CONCURRENCY_TEST_DATABASE_URL;
test('real PostgreSQL serializes concurrent allocation', { skip: !databaseUrl }, async () => {
  const url = new URL(databaseUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/tdtv_channel_identity_test') {
    throw new Error('Concurrency tests require localhost database tdtv_channel_identity_test.');
  }
  const run = promisify(execFile);
  const sql = (text) => run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '--dbname', databaseUrl, '-c', text]);
  const existing = await sql("select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r'");
  assert.equal(existing.stdout.trim(), '0', 'Use a new empty disposable database.');
  await sql(fixture.replace('create role anon; create role authenticated;', ''));
  await sql(migration);
  const allocate = (user) => sql(`select set_config('request.jwt.claim.sub','${user}',false);
    begin; select public.resolve_tdtv_channel(); select pg_sleep(1); commit`);
  const [a, b] = await Promise.all([allocate(owner), allocate(other)]);
  const first = JSON.parse(a.stdout.trim().split('\n').at(-1));
  const second = JSON.parse(b.stdout.trim().split('\n').at(-1));
  assert.notEqual(first.channel_number, second.channel_number);
  const [c, d] = await Promise.all([allocate(owner), allocate(owner)]);
  assert.equal(JSON.parse(c.stdout.trim().split('\n').at(-1)).channel_id, first.channel_id);
  assert.equal(JSON.parse(d.stdout.trim().split('\n').at(-1)).channel_id, first.channel_id);
});
