import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('fresh staging applies the real core schema and ordered staging migration history', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema storage;
      create table auth.users (
        id uuid primary key, email text not null, email_confirmed_at timestamptz,
        banned_until timestamptz, raw_user_meta_data jsonb not null default '{}'::jsonb,
        raw_app_meta_data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now()
      );
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
      $$;
      create table storage.buckets (
        id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
      );
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
      create function storage.foldername(text) returns text[] language sql immutable as $$
        select string_to_array($1, '/')
      $$;
      grant usage on schema public, auth to anon, authenticated, service_role;
    `);
    // PGlite already provides gen_random_uuid but does not package pgcrypto.
    const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    await db.exec(schema.replace('create extension if not exists pgcrypto;', ''));
    const dir = new URL('../migrations/', import.meta.url);
    for (const migration of (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()) {
      try {
        await db.exec(migration === '20261217030000_provision_platform_admin.sql'
          ? "delete from public.platform_admin_config where lower(admin_email) = 'info@promethean-games.com';"
          : await readFile(new URL(migration, dir), 'utf8'));
      } catch (error) {
        throw new Error(`${migration}: ${error.message}`, { cause: error });
      }
    }
    await db.exec(`
      insert into auth.users(id, email, email_confirmed_at) values
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin@staging.example.invalid', now()),
        ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'director@staging.example.invalid', now());
      select set_config('tdiab.staging_ref', 'aaaaaaaaaaaaaaaaaaaa', false),
        set_config('tdiab.production_ref', 'bbbbbbbbbbbbbbbbbbbb', false),
        set_config('tdiab.admin_user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);
    `);
    await db.exec(await readFile(new URL('../../staging/mark-staging.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../../staging/provision-admin.sql', import.meta.url), 'utf8'));
    await db.exec(`grant select, update on public.profiles to authenticated;
      set role authenticated;
      select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);`);
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, true);
    await db.exec(`reset role;
      insert into public.tournaments(id, owner_id, name, sync_snapshot, event_type)
      values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        'Staging Open', '{"name":"Staging Open","gameFormat":"9-Ball"}'::jsonb, 'STANDARD');
      set role authenticated;
      select public.set_tdtv_event_schedule('dddddddd-dddd-4ddd-8ddd-dddddddddddd', now() + interval '1 day', true);
      reset role; set role anon;`);
    assert.equal((await db.query(`select title from public.get_tdtv_event_schedule()
      where tournament_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'`)).rows[0].title, 'Staging Open');
    assert.equal((await db.query(`select public.get_public_tdtv_event('dddddddd-dddd-4ddd-8ddd-dddddddddddd')->>'title' as title`)).rows[0].title, 'Staging Open');
    await db.exec(`reset role; set role authenticated;
      select public.set_tdtv_event_schedule('dddddddd-dddd-4ddd-8ddd-dddddddddddd', now() + interval '1 day', false);
      reset role; set role anon;`);
    assert.equal((await db.query(`select public.get_public_tdtv_event('dddddddd-dddd-4ddd-8ddd-dddddddddddd') as event`)).rows[0].event, null);
    await db.exec('reset role; set role authenticated');
    await db.exec(`select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false)`);
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, false);
    await assert.rejects(db.exec("update public.profiles set role = 'PLATFORM_ADMIN' where id = auth.uid()"),
      /assignment|administrator|privilege/i);
  } finally {
    await db.close();
  }
});
