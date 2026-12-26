import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const admin = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const reconciliation = await readFile(new URL('../migrations/20261226010000_tdtv_lobby_reconciliation.sql', import.meta.url), 'utf8');
const original = await readFile(new URL('../migrations/20261221020000_tdtv_lobby_and_completed_tournaments.sql', import.meta.url), 'utf8');

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    insert into auth.users values ('${admin}'), ('${other}');
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create function public.is_platform_admin_user() returns boolean language sql stable as $$
      select auth.uid() = '${admin}'::uuid
    $$;
    grant usage on schema public, auth to anon, authenticated;
    create table public.tournaments (id text primary key, owner_id uuid, status text);
    create table public.tdtv_broadcasts (
      broadcast_id uuid primary key, owner_id uuid, tournament_id text, status text,
      ended_at timestamptz, updated_at timestamptz
    );
  `);
  return db;
}

test('reconciliation restores the client contract and preserves saved slides on repetition', async () => {
  const db = await setup();
  try {
    await db.exec(reconciliation);
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      const { rows } = await db.query('select slides, updated_at from public.tdtv_lobby_config where id = true');
      assert.equal(rows.length, 1);
      assert.deepEqual(rows[0].slides.map((slide) => slide.id), ['welcome', 'tutorial', 'venues']);
      assert.ok(rows[0].updated_at);
      await assert.rejects(db.exec("update public.tdtv_lobby_config set slides = '[]'"), /permission denied/);
      await assert.rejects(db.exec('delete from public.tdtv_lobby_config'), /permission denied/);
      await assert.rejects(db.exec("insert into public.tdtv_lobby_config (slides) values ('[]')"), /permission denied/);
      await db.exec('reset role');
    }

    await db.exec('set role authenticated');
    await assert.rejects(db.exec("select public.admin_save_tdtv_lobby('[]', now())"), /administrator/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${other}', false)`);
    await assert.rejects(db.exec("select public.admin_save_tdtv_lobby('[]', now())"), /administrator/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${admin}', false)`);
    await assert.rejects(db.exec("select public.admin_save_tdtv_lobby('[]', now())"), /between 1 and 10/);
    await assert.rejects(db.exec(`select public.admin_save_tdtv_lobby(
      '[{"id":"same","title":"One","body":"One"},{"id":"same","title":"Two","body":"Two"}]', now())`), /unique/);
    const revision = (await db.query('select updated_at from public.tdtv_lobby_config where id = true')).rows[0].updated_at;
    const slides = [{ id: 'custom', title: 'Welcome', body: 'Saved by an administrator' }];
    const saved = await db.query('select public.admin_save_tdtv_lobby($1::jsonb, $2::timestamptz) as updated_at',
      [JSON.stringify(slides), revision]);
    assert.ok(saved.rows[0].updated_at);
    await assert.rejects(db.query('select public.admin_save_tdtv_lobby($1::jsonb, $2::timestamptz)',
      [JSON.stringify(slides), revision]), /changed/);
    await db.exec('reset role');
    const before = (await db.query('select * from public.tdtv_lobby_config')).rows;
    assert.deepEqual(before[0].slides, slides);
    assert.equal(before[0].updated_by, admin);
    await db.exec(reconciliation);
    await db.exec(reconciliation);
    assert.deepEqual((await db.query('select * from public.tdtv_lobby_config')).rows, before);
    await db.exec('set role anon');
    await assert.rejects(db.exec("select public.admin_save_tdtv_lobby('[]', now())"), /permission denied/);
  } finally {
    await db.close();
  }
});

test('a compatible empty lobby receives the defaults without changing its definition', async () => {
  const db = await setup();
  try {
    await db.exec(reconciliation);
    await db.exec('delete from public.tdtv_lobby_config');
    await db.exec(reconciliation);
    const { rows } = await db.query('select slides from public.tdtv_lobby_config');
    assert.deepEqual(rows[0].slides.map((slide) => slide.id), ['welcome', 'tutorial', 'venues']);
  } finally {
    await db.close();
  }
});

test('reconciliation accepts the original migration and preserves its objects and data', async () => {
  const db = await setup();
  try {
    await db.exec(original);
    await db.exec(`update public.tdtv_lobby_config set slides = '[{"id":"existing","title":"Existing","body":"Keep"}]'`);
    const before = (await db.query(`
      select id, slides, updated_at, updated_by,
        (select oid::text from pg_proc where oid = 'public.admin_save_tdtv_lobby(jsonb,timestamptz)'::regprocedure) as function_oid
      from public.tdtv_lobby_config
    `)).rows;
    await db.exec(reconciliation);
    assert.deepEqual((await db.query(`
      select id, slides, updated_at, updated_by,
        (select oid::text from pg_proc where oid = 'public.admin_save_tdtv_lobby(jsonb,timestamptz)'::regprocedure) as function_oid
      from public.tdtv_lobby_config
    `)).rows, before);
  } finally {
    await db.close();
  }
});

test('incompatible definitions fail atomically without overwriting existing configuration', async (t) => {
  const cases = [
    ['table', 'alter table public.tdtv_lobby_config alter column slides drop not null', /columns or defaults/],
    ['constraint', 'alter table public.tdtv_lobby_config drop constraint tdtv_lobby_config_id_check', /constraints/],
    ['policy', `create policy unexpected_write on public.tdtv_lobby_config for update to authenticated using (true)`, /Unexpected TDTV lobby policy/],
    ['function', `create or replace function public.admin_save_tdtv_lobby(p_slides jsonb, p_expected_updated_at timestamptz)
      returns timestamptz language sql as 'select now()'`, /Incompatible TDTV lobby save function/],
  ];
  for (const [name, change, error] of cases) {
    await t.test(name, async () => {
      const db = await setup();
      try {
        await db.exec(reconciliation);
        await db.exec(`update public.tdtv_lobby_config set slides = '[{"id":"kept","title":"Kept","body":"Kept"}]'`);
        await db.exec(change);
        const before = (await db.query('select * from public.tdtv_lobby_config')).rows;
        await assert.rejects(db.exec(reconciliation), error);
        await db.exec('rollback');
        assert.deepEqual((await db.query('select * from public.tdtv_lobby_config')).rows, before);
      } finally {
        await db.close();
      }
    });
  }
});

test('a late conflict rolls back newly created lobby objects and default data', async () => {
  const db = await setup();
  try {
    await db.exec(`create function public.admin_save_tdtv_lobby(jsonb, timestamptz)
      returns timestamptz language sql as 'select now()'`);
    await assert.rejects(db.exec(reconciliation), /Incompatible TDTV lobby save function/);
    await db.exec('rollback');
    const { rows } = await db.query("select to_regclass('public.tdtv_lobby_config') as lobby");
    assert.equal(rows[0].lobby, null);
  } finally {
    await db.close();
  }
});
