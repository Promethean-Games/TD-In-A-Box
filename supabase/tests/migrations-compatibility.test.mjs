import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('all pending migrations apply in order to an isolated compatible schema', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create type public.user_role as enum ('PLATFORM_ADMIN', 'VENUE_ADMIN', 'TD', 'USER');
      create type public.subscription_tier as enum ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE');
      create table auth.users (
        id uuid primary key,
        email text not null,
        email_confirmed_at timestamptz,
        banned_until timestamptz,
        raw_user_meta_data jsonb not null default '{}'::jsonb,
        raw_app_meta_data jsonb not null default '{}'::jsonb,
        updated_at timestamptz not null default now()
      );
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.profiles (
        id uuid primary key references auth.users(id),
        name text not null default '',
        email text not null,
        role public.user_role not null default 'USER',
        tier public.subscription_tier not null default 'BASIC',
        status text not null default 'ACTIVE',
        verified boolean not null default false,
        venue_ids text[] not null default '{}',
        permissions text[] not null default '{}',
        td_profile_id text,
        td_channel_id integer,
        updated_at timestamptz not null default now()
      );
      create table public.platform_admin_config (
        admin_email text primary key,
        is_active boolean not null default true,
        verified_by text,
        verified_at timestamptz,
        updated_at timestamptz not null default now()
      );
      create table public.venues (id uuid primary key default gen_random_uuid());
      create table public.tournaments (
        id text primary key,
        owner_id uuid not null references auth.users(id),
        payout_positions integer not null default 1
      );
      create table public.tournament_players (
        id uuid primary key default gen_random_uuid(),
        tournament_id text not null references public.tournaments(id)
      );
      create table public.broadcast_configs (tournament_id text primary key);
      create table public.sponsors (id uuid primary key default gen_random_uuid());
      create table public.channels (id text primary key);
      insert into auth.users (id, email, email_confirmed_at)
        values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'director@example.invalid', now()),
               ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'info@promethean-games.com', now()),
               ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'viewer@example.invalid', now());
      insert into public.profiles (id, email, role, tier, status, verified)
        values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'director@example.invalid', 'TD', 'BASIC', 'ACTIVE', false),
               ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'viewer@example.invalid', 'USER', 'BASIC', 'ACTIVE', false);
      insert into public.channels (id) values ('channel-fixture');
      grant usage on schema public, auth to anon, authenticated, service_role;
    `);

    const migrationDirectory = new URL('../migrations/', import.meta.url);
    const migrationFiles = (await readdir(migrationDirectory))
      .filter((name) => name.endsWith('.sql'))
      .sort();
    assert.ok(migrationFiles.length > 0, 'pending migrations are present');
    for (const migration of migrationFiles) {
      await db.exec(await readFile(new URL(migration, migrationDirectory), 'utf8'));
    }

    await db.exec(`
      set role authenticated;
      select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);
    `);
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, true);
    assert.equal((await db.query('select count(*)::int as count from public.channels')).rows[0].count, 1);
    await db.exec(`
      select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
    `);
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, false);
    assert.equal((await db.query('select count(*)::int as count from public.channels')).rows[0].count, 0);
    await db.exec(`
      select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false);
    `);
    assert.equal((await db.query('select count(*)::int as count from public.channels')).rows[0].count, 0);
    await db.exec('reset role');
    await db.exec(`
      insert into auth.users (id, email, raw_app_meta_data) values
        ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'missing@example.invalid', '{"role":"TD","tier":"PRO_PLUS","status":"ACTIVE"}'),
        ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'suspended@example.invalid', '{"role":"USER","status":"SUSPENDED"}'),
        ('ffffffff-ffff-4fff-8fff-ffffffffffff', 'banned@example.invalid', '{"role":"USER","status":"ACTIVE"}');
      update auth.users set banned_until = now() + interval '1 day'
        where id = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
      set role authenticated;
      select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false);
      select public.provision_director(false);
    `);
    await db.exec('reset role');
    assert.equal((await db.query("select role from public.profiles where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'")).rows[0].role, 'USER');
    await db.exec(`
      set role authenticated;
      select public.provision_director(true);
      select public.provision_director(true);
      select public.dismiss_director_welcome();
      select public.dismiss_director_welcome();
    `);
    await db.exec('reset role');
    assert.equal((await db.query("select role from public.profiles where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'")).rows[0].role, 'TD');
    assert.equal((await db.query("select count(*)::int as count from public.director_welcome where user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' and dismissed_at is not null")).rows[0].count, 1);
    await db.exec(`
      set role authenticated;
      select set_config('request.jwt.claim.sub', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', false);
      select public.provision_director(false);
    `);
    await db.exec('reset role');
    assert.equal((await db.query("select tier from public.profiles where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'")).rows[0].tier, 'PRO_PLUS');
    await db.exec(`set role authenticated;
      select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', false);`);
    await assert.rejects(db.exec('select public.provision_director(true)'), /not active/);
    await db.exec("select set_config('request.jwt.claim.sub', 'ffffffff-ffff-4fff-8fff-ffffffffffff', false)");
    await assert.rejects(db.exec('select public.provision_director(true)'), /not active/);
    await db.exec("select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false); select public.provision_director(true)");
    await db.exec('reset role');
    assert.equal((await db.query("select role from public.profiles where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'")).rows[0].role, 'PLATFORM_ADMIN');
    await db.exec(`
      create policy fixture_owner_profile on public.profiles for all to authenticated
        using (id = auth.uid()) with check (id = auth.uid());
      grant select, update on public.profiles to authenticated;
      set role authenticated;
      select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false);
    `);
    await assert.rejects(db.exec("update public.profiles set tier = 'PRO_PLUS' where id = auth.uid()"), /administrator/);
    await assert.rejects(db.exec("update public.profiles set role = 'PLATFORM_ADMIN' where id = auth.uid()"), /administrator/);
    await db.exec(`
      reset role;
      create trigger fixture_new_user after insert on auth.users
        for each row execute function public.handle_new_user();
      insert into auth.users (id, email, raw_user_meta_data)
        values ('11111111-1111-4111-8111-111111111111', 'new@example.invalid',
          '{"portal_target":"directors","username":"new-director"}');
    `);
    assert.deepEqual((await db.query("select role, tier from public.profiles where id = '11111111-1111-4111-8111-111111111111'")).rows[0],
      { role: 'TD', tier: 'BASIC' });
    assert.equal((await db.query("select count(*)::int as count from public.director_welcome where user_id = '11111111-1111-4111-8111-111111111111'")).rows[0].count, 1);
    assert.equal(
      (await db.query("select count(*)::int as count from pg_policies where schemaname = 'public'")).rows[0].count > 0,
      true
    );
    assert.equal(
      (await db.query(`select count(*)::int as count from information_schema.tables
        where table_schema = 'public' and table_name in (
          'tdtv_comments', 'tdtv_broadcasts', 'stripe_subscriptions', 'platform_admin_audit_events'
        )`)).rows[0].count,
      4
    );
  } finally {
    await db.close();
  }
});
