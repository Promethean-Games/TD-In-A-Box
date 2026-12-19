import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('ToC seasons are owner-scoped and enforce valid rules', async () => {
  const db = new PGlite();
  const first = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const second = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      insert into auth.users values ('${first}'), ('${second}');
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function public.director_server_entitled(uuid, text) returns boolean language sql stable as $$
        select $1 = auth.uid()
      $$;
      grant usage on schema public, auth to authenticated;
    `);
    await db.exec(await readFile(new URL('../migrations/20261219120000_toc_seasons.sql', import.meta.url), 'utf8'));
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${first}', false)`);
    const insert = `insert into public.toc_seasons
      (id, owner_id, name, starts_on, ends_on, appearances_required, podiums_required, podium_cutoff, qualification_rule)
      values ($1, $2, 'Season', '2026-01-01', '2026-12-31', 2, 1, 4, 'BOTH')`;
    const id = '11111111-1111-4111-8111-111111111111';
    await db.query(insert, [id, first]);
    assert.equal((await db.query('select revision from public.toc_seasons where id = $1', [id])).rows[0].revision, 1);
    await db.query('update public.toc_seasons set name = $1 where id = $2 and revision = $3', ['Updated', id, 1]);
    assert.equal((await db.query('update public.toc_seasons set name = $1 where id = $2 and revision = $3 returning id', ['Stale', id, 1])).rows.length, 0);
    await assert.rejects(db.query(insert, ['22222222-2222-4222-8222-222222222222', second]), /row-level security/);
    await assert.rejects(db.query('update public.toc_seasons set podium_cutoff = 0 where id = $1', [id]), /check constraint/);
    await assert.rejects(db.query('update public.toc_seasons set ends_on = $1 where id = $2', ['2025-01-01', id]), /check constraint/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${second}', false)`);
    assert.equal((await db.query('select * from public.toc_seasons')).rows.length, 0);
    assert.equal((await db.query('update public.toc_seasons set name = $1 where id = $2 returning id', ['Changed', id])).rows.length, 0);
  } finally {
    await db.close();
  }
});
