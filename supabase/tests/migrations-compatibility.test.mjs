import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

for (const environment of ['production-upgrade', 'fresh-staging']) test(`${environment}: ordered migrations and administrator operations`, async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create schema storage;
      create table storage.buckets (
        id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
      );
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
      create function storage.foldername(text) returns text[] language sql immutable as $$
        select string_to_array($1, '/')
      $$;
      create type public.user_role as enum ('PLATFORM_ADMIN', 'VENUE_ADMIN', 'TD', 'USER');
      create type public.subscription_tier as enum ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE');
      create type public.account_status as enum ('ACTIVE', 'INACTIVE', 'SUSPENDED');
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
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
      $$;
      create table public.profiles (
        id uuid primary key references auth.users(id),
        name text not null default '',
        email text not null,
        role public.user_role not null default 'USER',
        tier public.subscription_tier not null default 'BASIC',
        status public.account_status not null default 'ACTIVE',
        verified boolean not null default false,
        venue_ids text[] not null default '{}',
        permissions text[] not null default '{}',
        td_profile_id text,
        td_channel_id integer,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create table public.platform_admin_config (
        admin_email text primary key,
        is_active boolean not null default true,
        verified_by text,
        verified_at timestamptz,
        updated_at timestamptz not null default now()
      );
      create table public.venues (
        id uuid primary key default gen_random_uuid(),
        name text not null,
        slug text not null unique,
        contact_email text,
        status public.account_status not null default 'ACTIVE',
        region text,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create table public.tournaments (
        id text primary key,
        owner_id uuid not null references auth.users(id),
        format text not null default 'SINGLE_ELIMINATION',
        status text not null default 'DRAFT',
        is_template boolean not null default false,
        payout_positions integer not null default 1
      );
      create table public.tournament_players (
        id uuid primary key default gen_random_uuid(),
        tournament_id text not null references public.tournaments(id)
      );
      create table public.broadcast_configs (tournament_id text primary key);
      create table public.sponsors (id uuid primary key default gen_random_uuid());
      create table public.channels (id text primary key, number integer, owner_id uuid, owner_type text);
      insert into auth.users (id, email, email_confirmed_at)
        values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'director@example.invalid', now()),
               ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '${environment === 'fresh-staging' ? 'admin@staging.example.invalid' : 'info@promethean-games.com'}', now()),
               ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'viewer@example.invalid', now());
      insert into public.profiles (id, email, role, tier, status, verified)
        values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'director@example.invalid', 'TD', 'BASIC', 'ACTIVE', false),
               ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'viewer@example.invalid', 'USER', 'BASIC', 'ACTIVE', false);
      insert into public.venues(id, name, slug, region)
        values ('99999999-9999-4999-8999-999999999999', 'Fixture Hall', 'fixture-hall', 'Midwest');
      insert into public.channels(id, number, owner_id, owner_type)
        values ('rls-channel-fixture', 99, '99999999-9999-4999-8999-999999999999', 'VENUE');
      grant usage on schema public, auth to anon, authenticated, service_role;
    `);

    const migrationDirectory = new URL('../migrations/', import.meta.url);
    const migrationFiles = (await readdir(migrationDirectory))
      .filter((name) => name.endsWith('.sql'))
      .sort();
    assert.ok(migrationFiles.length > 0, 'pending migrations are present');
    if (environment === 'fresh-staging') {
      await db.exec(`insert into public.profiles(id, email)
        values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin@staging.example.invalid')`);
    }
    for (const migration of migrationFiles) {
      if (environment === 'fresh-staging' && migration === '20261217030000_provision_platform_admin.sql') {
        await db.exec("delete from public.platform_admin_config where lower(admin_email) = 'info@promethean-games.com'");
        continue;
      }
      if (environment === 'production-upgrade' && migration === '20261226060000_account_affiliations.sql') {
        await db.exec('drop function public.get_public_tdtv_event(text)');
      }
      await db.exec(await readFile(new URL(migration, migrationDirectory), 'utf8'));
    }
    assert.equal((await db.query("select to_regprocedure('public.get_public_tdtv_event(text)') is not null as present")).rows[0].present,
      environment === 'fresh-staging');

    if (environment === 'production-upgrade') {
      await db.exec(`select set_config('tdiab.staging_ref', 'aaaaaaaaaaaaaaaaaaaa', false),
        set_config('tdiab.production_ref', 'bbbbbbbbbbbbbbbbbbbb', false)`);
      await assert.rejects(db.exec(await readFile(new URL('../../staging/mark-staging.sql', import.meta.url), 'utf8')),
        /before any administrator assignments/);
      await db.exec('rollback');
    } else {
      await db.exec(`select set_config('tdiab.staging_ref', 'aaaaaaaaaaaaaaaaaaaa', false),
        set_config('tdiab.production_ref', 'bbbbbbbbbbbbbbbbbbbb', false),
        set_config('tdiab.admin_user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false)`);
      const provision = await readFile(new URL('../../staging/provision-admin.sql', import.meta.url), 'utf8');
      await assert.rejects(db.exec(provision), /Missing staging environment marker/);
      await db.exec('rollback');
      await db.exec(`select set_config('tdiab.production_ref', 'aaaaaaaaaaaaaaaaaaaa', false)`);
      await assert.rejects(db.exec(provision), /Distinct staging and production/);
      await db.exec('rollback');
      await db.exec(`select set_config('tdiab.production_ref', 'bbbbbbbbbbbbbbbbbbbb', false)`);
      await db.exec(await readFile(new URL('../../staging/mark-staging.sql', import.meta.url), 'utf8'));
      await db.exec(`select set_config('tdiab.staging_ref', 'cccccccccccccccccccc', false)`);
      await assert.rejects(db.exec(provision), /marker does not match/);
      await db.exec('rollback');
      await db.exec(`select set_config('tdiab.staging_ref', 'aaaaaaaaaaaaaaaaaaaa', false),
        set_config('tdiab.admin_user_id', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', false)`);
      await assert.rejects(db.exec(provision), /existing, confirmed, unbanned/);
      await db.exec('rollback');
      await db.exec(`select set_config('tdiab.admin_user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false)`);
      await db.exec(provision);
      await db.exec(provision);
      assert.equal((await db.query("select count(*)::int as count from auth.users where lower(email) = 'info@promethean-games.com'")).rows[0].count, 0);
    }

    await db.exec(`
      set role authenticated;
      select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);
    `);
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, true);
    await assert.rejects(db.exec(`insert into public.platform_admin_assignments(user_id)
      values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')`), /permission denied/);
    assert.equal((await db.query(`select has_function_privilege('authenticated',
      'public.is_platform_admin_subject(uuid)', 'execute') as allowed`)).rows[0].allowed, false);
    await db.exec(`select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false)`);
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, false);
    await db.exec(`select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false); reset role`);
    await db.exec('update public.platform_admin_config set is_active = false');
    await db.exec('set role authenticated');
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, false);
    await db.exec('reset role; update public.platform_admin_config set is_active = true; set role authenticated');
    await db.exec('reset role; delete from public.platform_admin_assignments; set role authenticated');
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, false);
    await db.exec(`reset role; insert into public.platform_admin_assignments(user_id)
      values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'); set role authenticated`);
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, true);
    assert.equal((await db.query(`select has_function_privilege('anon',
      'public.is_platform_admin_user()', 'execute') as allowed`)).rows[0].allowed, false);
    assert.equal((await db.query('select count(*)::int as count from public.channels')).rows[0].count, 1);
    await db.exec(`select public.admin_set_director_complimentary_tier(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'PRO', 'BASIC', 'BASIC')`);
    assert.equal((await db.query(`select complimentary_tier from public.admin_director_tier_details(
      array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid])`)).rows[0].complimentary_tier, 'PRO');
    await assert.rejects(db.exec(`select public.admin_set_director_complimentary_tier(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BASIC', 'BASIC', 'BASIC')`), /changed/);
    await db.exec(`select public.admin_set_director_complimentary_tier(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BASIC', 'PRO', 'BASIC')`);
    await db.exec(`select public.admin_update_director('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Updated Director', 'updated-director', 'INACTIVE')`);
    await db.exec('reset role');
    const deactivated = (await db.query(`select p.name, p.username, p.status, u.banned_until = '9999-12-31 00:00:00+00'::timestamptz as banned,
      u.raw_app_meta_data->>'status' as metadata_status from public.profiles p join auth.users u on u.id = p.id
      where p.id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'`)).rows[0];
    assert.deepEqual(deactivated, { name: 'Updated Director', username: 'updated-director', status: 'INACTIVE', banned: true, metadata_status: 'INACTIVE' });
    await db.exec('set role authenticated');
    await db.exec(`select public.admin_update_director('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Updated Director', 'updated-director', 'ACTIVE')`);
    await db.exec('reset role');
    assert.equal((await db.query(`select banned_until is null as restored from auth.users
      where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'`)).rows[0].restored, true);
    assert.equal((await db.query(`select raw_user_meta_data->>'username' as username from auth.users
      where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'`)).rows[0].username, 'updated-director');
    await db.exec('set role authenticated');
    assert.equal((await db.query(`select count(*)::int as count from public.platform_admin_audit_events
      where action = 'director_account_updated'`)).rows[0].count, 2);
    await assert.rejects(db.exec(`select public.admin_update_director('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Admin', null, 'INACTIVE')`), /not found/);
    await assert.rejects(db.exec(`select public.admin_update_director('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Director', '!', 'ACTIVE')`), /Invalid director details/);
    await db.exec(`
      select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
    `);
    assert.equal((await db.query('select public.is_platform_admin_user() as allowed')).rows[0].allowed, false);
    await assert.rejects(db.exec(`select public.admin_set_director_complimentary_tier(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'VENUE', 'BASIC', 'BASIC')`), /administrator required/);
    await assert.rejects(db.exec(`select public.admin_update_director('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Not allowed', null, 'ACTIVE')`), /administrator required/);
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
    await db.exec('set role authenticated');
    await assert.rejects(db.exec('select public.provision_director(true)'), /explicit director registration/);
    await db.exec(`
      select public.register_existing_director('existing-director');
      select public.register_existing_director('existing-director');
      select public.dismiss_director_welcome();
      select public.dismiss_director_welcome();
    `);
    await db.exec('reset role');
    assert.equal((await db.query("select role from public.profiles where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'")).rows[0].role, 'USER');
    assert.equal((await db.query("select raw_app_meta_data->>'director_access' as allowed from auth.users where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'")).rows[0].allowed, 'true');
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
    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data)
        values ('22222222-2222-4222-8222-222222222222', 'viewer2@example.invalid',
          '{"portal_target":"viewer","name":"Alice","first_name":"Alice","last_name":"Private","location":"Austin"}');
      insert into public.tdtv_channel_identities(channel_id, channel_number, owner_id, channel_type) values
        ('viewer-chat-channel', '04', '11111111-1111-4111-8111-111111111111', 'LEGACY'),
        ('channel-fixture', '01', '11111111-1111-4111-8111-111111111111', 'LEGACY'),
        ('channel-source', '02', '11111111-1111-4111-8111-111111111111', 'LEGACY');
      insert into public.tdtv_broadcasts
        (broadcast_id, owner_id, tournament_id, channel_id, channel_number, title, scheduled_start_at, status, heartbeat_at)
        values ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
          'viewer-chat', 'viewer-chat-channel', '04', 'Viewer chat', now(), 'LIVE', now());
      set role authenticated;
      select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
    `);
    await db.exec(`select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false); begin`);
    const grantedComment = await db.query(`select display_name from public.post_tdtv_comment(
      '88888888-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'Fake', 'Hello')`);
    assert.equal(grantedComment.rows[0].display_name, 'existing-director');
    await db.exec(`rollback; select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false)`);
    assert.deepEqual((await db.query('select first_name, last_name, location from public.viewer_profiles')).rows,
      [{ first_name: 'Alice', last_name: 'Private', location: 'Austin' }]);
    await assert.rejects(db.exec("select public.admin_list_visitors()"), /Trusted platform administrator/);
    await assert.rejects(db.exec("update public.viewer_profiles set first_name = 'Changed'"), /permission denied/);
    const viewerComment = await db.query(`select display_name from public.post_tdtv_comment(
      '33333333-3333-4333-8333-333333333333', 'aaaaaaaa-0000-4000-8000-000000000001', 'Impersonated', 'Hello')`);
    assert.deepEqual(viewerComment.rows, [{ display_name: 'Alice' }]);
    await db.exec("select public.register_existing_director('alice-td')");
    assert.equal((await db.query("select role from public.profiles where id = auth.uid()")).rows[0].role, 'USER');
    await db.exec('reset role');
    assert.equal((await db.query("select public.director_server_entitled(auth.uid(), 'tournament.basic') as allowed")).rows[0].allowed, true);
    assert.equal((await db.query("select public.director_server_entitled(auth.uid(), 'broadcast.tdtv') as allowed")).rows[0].allowed, false);
    await db.exec(`begin;
      update public.profiles set tier = 'PRO_PLUS' where id = auth.uid();
      set role authenticated`);
    assert.equal((await db.query("select public.resolve_tdtv_channel() as result")).rows[0].result.channel_type, 'TD');
    await db.exec('rollback');
    await db.exec(`grant select, insert, update, delete on public.tournaments to authenticated;
      set role authenticated;
      insert into public.tournaments(id, owner_id) values ('registered-user-event', auth.uid());
      select public.record_director_conversion('welcome_modal_viewed', 'dashboard', 'general', '88888888-8888-4888-8888-888888888888')`);
    assert.equal((await db.query("select count(*)::int as count from public.viewer_profiles")).rows[0].count, 1);
    await db.exec(`select set_config('request.jwt.claims', '{"is_anonymous":true}', false)`);
    await assert.rejects(db.exec(`select * from public.post_tdtv_comment(
      '44444444-4444-4444-8444-444444444444', 'aaaaaaaa-0000-4000-8000-000000000001', 'Guest', 'Hello')`), /Sign in/);
    await db.exec(`select set_config('request.jwt.claims', '{}', false);
      select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false)`);
    assert.equal((await db.query('select count(*)::int as count from public.viewer_profiles')).rows[0].count, 0);
    assert.deepEqual((await db.query(`select display_name from public.post_tdtv_comment(
      '44444444-4444-4444-8444-444444444444', 'aaaaaaaa-0000-4000-8000-000000000001', 'Fake', 'Hello')`)).rows,
      [{ display_name: 'new-director' }]);
    await db.exec("select public.join_viewer_comments('Director', 'Example')");
    assert.equal((await db.query("select count(*)::int as count from public.viewer_profiles")).rows[0].count, 1);
    await db.exec("select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false)");
    const visitors = (await db.query("select public.admin_list_visitors() as result")).rows[0].result;
    assert.equal(visitors.total, 2);
    assert.equal(visitors.rows.find((row) => row.first_name === 'Alice').is_director, true);
    assert.equal(visitors.rows.find((row) => row.first_name === 'Director').comment_count, 1);
    assert.equal((await db.query("select public.admin_list_visitors('alice', 'TD') as result")).rows[0].result.total, 1);
    await db.exec(`reset role;
      insert into auth.users (id, email) values ('66666666-6666-4666-8666-666666666666', 'manager@example.invalid');
      insert into auth.users (id, email) values ('88888888-8888-4888-8888-888888888888', 'manager-only@example.invalid');
      update public.profiles set role = 'VENUE_ADMIN', tier = 'VENUE' where id = '66666666-6666-4666-8666-666666666666';
      update public.profiles set role = 'VENUE_ADMIN' where id = '88888888-8888-4888-8888-888888888888';
      insert into public.stripe_customers(user_id, stripe_customer_id, livemode)
        values ('66666666-6666-4666-8666-666666666666', 'cus-venue-manager-fixture', false);
      insert into public.stripe_subscriptions(
        stripe_subscription_id, user_id, stripe_customer_id, stripe_price_id, tier, status,
        current_period_end, livemode
      ) values (
        'sub-venue-manager-fixture', '66666666-6666-4666-8666-666666666666',
        'cus-venue-manager-fixture', 'price-venue-fixture', 'VENUE', 'active',
        now() + interval '1 day', false
      );
      set role authenticated;
      select set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', false);
      select public.join_viewer_comments('Venue', 'Manager');`);
    await assert.rejects(db.exec("select public.resolve_tdtv_channel()"), /No authoritative channel assignment/);
    await assert.rejects(db.exec("select public.admin_list_venues()"), /Trusted platform administrator/);
    await assert.rejects(db.exec("select public.admin_list_venue_managers()"), /Trusted platform administrator/);
    await db.exec("select public.register_existing_director('venue-manager')");
    await db.exec('begin');
    assert.equal((await db.query("select public.resolve_tdtv_channel() as result")).rows[0].result.channel_type, 'TD');
    await db.exec('rollback');
    await db.exec(`begin; reset role;
      update public.profiles set tier = 'BASIC' where id = auth.uid();
      set role authenticated`);
    await assert.rejects(db.exec("select public.resolve_tdtv_channel()"), /required TDTV entitlement/);
    await db.exec(`rollback; reset role;
      update public.profiles set venue_ids = array['99999999-9999-4999-8999-999999999999', 'missing-venue']
        where id = '66666666-6666-4666-8666-666666666666';
      set role authenticated;
      select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);`);
    const managers = (await db.query("select public.admin_list_visitors('', 'VENUE_MANAGER') as result")).rows[0].result;
    assert.equal(managers.total, 1);
    assert.equal(managers.rows[0].is_venue_manager, true);
    assert.equal(managers.rows[0].is_director, true);
    const venueDirectory = (await db.query("select public.admin_list_venues() as result")).rows[0].result;
    assert.equal(venueDirectory.total, 1);
    assert.equal(venueDirectory.rows[0].id, '99999999-9999-4999-8999-999999999999');
    assert.equal(venueDirectory.rows[0].name, 'Fixture Hall');
    assert.equal(venueDirectory.rows[0].status, 'ACTIVE');
    assert.equal(venueDirectory.rows[0].region, 'Midwest');
    assert.equal((await db.query("select public.admin_list_venues(0, 'fixture') as result")).rows[0].result.total, 1);
    assert.equal((await db.query("select public.admin_list_venues(0, 'not found') as result")).rows[0].result.total, 0);
    const managerDirectory = (await db.query("select public.admin_list_venue_managers() as result")).rows[0].result;
    assert.equal(managerDirectory.total, 2);
    const multiManager = managerDirectory.rows.find((row) => row.id === '66666666-6666-4666-8666-666666666666');
    assert.equal(multiManager.is_director, true);
    assert.equal(multiManager.is_visitor, true);
    assert.deepEqual(multiManager.venues.map((venue) => venue.id), ['99999999-9999-4999-8999-999999999999']);
    assert.equal(multiManager.venues[0].name, 'Fixture Hall');
    const onlyManager = managerDirectory.rows.find((row) => row.id === '88888888-8888-4888-8888-888888888888');
    assert.equal(onlyManager.is_director, false);
    assert.equal(onlyManager.is_visitor, false);
    assert.deepEqual(onlyManager.venues, []);
    assert.equal((await db.query("select public.admin_list_venue_managers(0, 'manager-only') as result")).rows[0].result.total, 1);
    assert.equal((await db.query("select public.admin_list_venue_managers(0, '', '88888888-8888-4888-8888-888888888888') as result")).rows[0].result.total, 1);
    await assert.rejects(db.exec("select public.admin_list_venues(-1, '')"), /Invalid venue filter/);
    await assert.rejects(db.exec("select public.admin_list_venue_managers(0, repeat('x', 201))"), /Invalid venue manager filter/);
    assert.equal((await db.query("select has_function_privilege('anon', 'public.admin_list_venue_managers(integer,text,uuid)', 'execute') as allowed")).rows[0].allowed, false);
    assert.equal((await db.query("select has_function_privilege('anon', 'public.admin_list_venues(integer,text)', 'execute') as allowed")).rows[0].allowed, false);
    const accountRoles = (await db.query("select * from public.admin_account_roles(array['66666666-6666-4666-8666-666666666666'::uuid])")).rows[0];
    assert.deepEqual(accountRoles, { user_id: '66666666-6666-4666-8666-666666666666', is_director: true, is_visitor: true, is_venue_manager: true });
    const registeredTier = (await db.query("select * from public.admin_director_tier_details(array['22222222-2222-4222-8222-222222222222'::uuid])")).rows[0];
    assert.equal(registeredTier.complimentary_tier, 'BASIC');
    const directors = (await db.query("select public.admin_list_director_affiliations(0, '', '66666666-6666-4666-8666-666666666666') as result")).rows[0].result;
    assert.equal(directors.total, 1);
    assert.equal(directors.rows[0].is_visitor, true);
    assert.equal(directors.rows[0].is_venue_manager, true);
    assert.equal(directors.rows[0].managed_director, false);
    await db.exec(`reset role;
      insert into auth.users (id, email) values ('77777777-7777-4777-8777-777777777777', 'directory@example.invalid');
      insert into public.director_affiliations(user_id) values ('77777777-7777-4777-8777-777777777777');
      update public.profiles set tier = 'PRO_PLUS' where id = '77777777-7777-4777-8777-777777777777';
      set role authenticated;
      select set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', false);`);
    await assert.rejects(db.exec("select public.admin_list_director_affiliations()"), /Trusted platform administrator/);
    await assert.rejects(db.exec("insert into public.director_access_grants(user_id) values (auth.uid())"), /permission denied/);
    await assert.rejects(db.exec("select public.resolve_tdtv_channel()"), /required TDTV entitlement/);
    await assert.rejects(db.exec(`select * from public.post_tdtv_comment(
      '88888888-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', 'Fake', 'Hello')`), /profile is required/);
    await assert.rejects(db.exec("select public.register_existing_director('alice-td')"), /unique|duplicate/i);
    await db.exec(`select set_config('request.jwt.claims', '{"is_anonymous":true}', false)`);
    await assert.rejects(db.exec("select public.register_existing_director('directory-user')"), /active account/);
    await db.exec(`select set_config('request.jwt.claims', '{}', false)`);
    await db.exec('reset role');
    assert.equal((await db.query("select public.director_server_entitled(auth.uid(), 'tournament.basic') as allowed")).rows[0].allowed, false);
    const managerState = (await db.query(`select p.role, u.raw_app_meta_data->>'role' as metadata_role,
      (select count(*)::int from public.director_access_grants g where g.user_id = p.id) as grants
      from public.profiles p join auth.users u on u.id = p.id
      where p.id = '66666666-6666-4666-8666-666666666666'`)).rows[0];
    assert.equal(managerState.role, 'VENUE_ADMIN');
    assert.equal(managerState.grants, 0);
    await db.exec('set role authenticated');
    await db.exec("select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false)");
    await db.exec("set role anon");
    assert.equal((await db.query("select count(*)::int as count from public.tdtv_comments where tournament_id = 'aaaaaaaa-0000-4000-8000-000000000001'")).rows[0].count, 2);
    await assert.rejects(db.exec(`select * from public.post_tdtv_comment(
      '55555555-5555-4555-8555-555555555555', 'aaaaaaaa-0000-4000-8000-000000000001', 'Guest', 'Hello')`), /permission denied/);
    await db.exec(`set role authenticated;
      select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false)`);
    await assert.rejects(db.exec("select public.close_tdtv_comment_room('viewer-chat')"), /registered to your account/);
    await db.exec("select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false)");
    await db.exec("select public.close_tdtv_comment_room('viewer-chat')");
    assert.equal((await db.query("select count(*)::int as count from public.tdtv_comments where tournament_id = 'aaaaaaaa-0000-4000-8000-000000000001'")).rows[0].count, 0);
    await assert.rejects(db.exec(`select * from public.post_tdtv_comment(
      '44444444-4444-4444-8444-444444444444', 'aaaaaaaa-0000-4000-8000-000000000001', 'Fake', 'Hello')`), /closed/);
    await db.exec(`
      reset role;
      grant insert, delete on public.profiles to authenticated;
      set role authenticated;
      select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
      delete from public.profiles where id = auth.uid();
    `);
    await assert.rejects(db.exec(`insert into public.profiles (id, email, role)
      values (auth.uid(), 'viewer2@example.invalid', 'TD')`), /trusted provisioning/);
    await assert.rejects(db.exec('select public.provision_director(false)'), /identity requires review/);
    await assert.rejects(db.exec('select public.reserve_viewer_signup()'), /permission denied/);
    await db.exec('reset role; set role service_role');
    assert.equal((await db.query('select count(*)::int as count from generate_series(1, 30) where public.reserve_viewer_signup()')).rows[0].count, 30);
    assert.equal((await db.query('select public.reserve_viewer_signup() as allowed')).rows[0].allowed, false);
    await db.exec('reset role');
    await db.exec(`
      grant select, insert, update, delete on public.tournaments, public.broadcast_configs to authenticated;
      set role authenticated;
      select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
      insert into public.tournaments(id, owner_id) values ('basic-fixture', auth.uid());
    `);
    await assert.rejects(db.exec("insert into public.tournaments(id, owner_id, format) values ('premium-fixture', auth.uid(), 'MODIFIED_ELIMINATION')"), /requires Pro/);
    await assert.rejects(db.exec("insert into public.tournaments(id, owner_id, is_template) values ('template-fixture', auth.uid(), true)"), /require Pro/);
    await assert.rejects(db.exec("insert into public.broadcast_configs(tournament_id) values ('basic-fixture')"), /row-level security/);
    await assert.rejects(db.exec("select public.director_conversion_report(30)"), /administrator required/);
    await assert.rejects(db.exec("select * from public.director_conversion_events"), /permission denied/);
    await db.exec(`
      select public.record_director_conversion('premium_feature_clicked','tournament','instant_replay','12345678-1234-4234-8234-123456789abc');
      select public.record_director_conversion('premium_feature_clicked','tournament','instant_replay','12345678-1234-4234-8234-123456789abc');
    `);
    await assert.rejects(db.exec("select public.record_director_conversion('subscription_activated','account','general','12345678-1234-4234-8234-123456789abc')"), /Invalid conversion/);
    await db.exec(`
      reset role;
      update public.profiles set tier = 'PRO_PLUS' where id = '11111111-1111-4111-8111-111111111111';
      set role authenticated;
      insert into public.broadcast_configs(tournament_id) values ('basic-fixture');
      insert into public.tournaments(id, owner_id, format) values ('premium-fixture', auth.uid(), 'MODIFIED_ELIMINATION');
      select public.report_tournament_camera_presence('basic-fixture', '11111111-aaaa-4111-8111-111111111111', 2);
      select public.report_tournament_camera_presence('basic-fixture', '22222222-aaaa-4111-8111-111111111111', 1);
      select public.report_tournament_camera_presence('premium-fixture', '11111111-aaaa-4111-8111-111111111111', 3);
    `);
    await assert.rejects(db.exec("select * from public.admin_tournament_camera_counts(array['basic-fixture'])"), /administrator required/);
    await assert.rejects(db.exec("select * from public.tournament_camera_presence"), /permission denied/);
    await assert.rejects(db.exec("select public.report_tournament_camera_presence('basic-fixture', '11111111-aaaa-4111-8111-111111111111', 33)"), /Invalid camera presence/);
    await db.exec(`select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false)`);
    await assert.rejects(db.exec("select public.report_tournament_camera_presence('basic-fixture', '11111111-aaaa-4111-8111-111111111111', 1)"), /Synchronize your tournament/);
    assert.deepEqual((await db.query("select * from public.admin_tournament_camera_counts(array['basic-fixture','premium-fixture','missing']) order by tournament_id")).rows, [
      { tournament_id: 'basic-fixture', camera_count: 3 },
      { tournament_id: 'premium-fixture', camera_count: 3 }
    ]);
    await db.exec(`
      reset role;
      update public.tournament_camera_presence set updated_at = now() - interval '91 seconds'
        where tournament_id = 'basic-fixture' and session_id = '22222222-aaaa-4111-8111-111111111111';
      set role authenticated;
    `);
    assert.equal((await db.query("select camera_count from public.admin_tournament_camera_counts(array['basic-fixture'])")).rows[0].camera_count, 2);
    await db.exec(`
      select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
      select public.report_tournament_camera_presence('basic-fixture', '11111111-aaaa-4111-8111-111111111111', 0);
      select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);
    `);
    assert.equal((await db.query("select count(*)::int as count from public.admin_tournament_camera_counts(array['basic-fixture'])")).rows[0].count, 0);
    await db.exec(`
      reset role;
      update public.profiles set tier = 'BASIC' where id = '11111111-1111-4111-8111-111111111111';
      set role authenticated;
      select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
    `);
    await assert.rejects(db.exec("select public.report_tournament_camera_presence('basic-fixture', '11111111-aaaa-4111-8111-111111111111', 1)"), /broadcast access/);
    await db.exec(`
      update public.tournaments set payout_positions = 2 where id = 'premium-fixture';
      reset role;
      update public.profiles set status = 'SUSPENDED' where id = '11111111-1111-4111-8111-111111111111';
      set role authenticated;
    `);
    assert.equal((await db.query("select count(*)::int as count from public.tournaments where id='basic-fixture'")).rows[0].count, 0);
    assert.equal((await db.query("select count(*)::int as count from public.broadcast_configs")).rows[0].count, 0);
    await db.exec(`
      reset role;
      update public.profiles set status = 'ACTIVE' where id = '11111111-1111-4111-8111-111111111111';
      set role authenticated;
      select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);
    `);
    const report = (await db.query("select public.director_conversion_report(30) as data")).rows[0].data;
    assert.equal(report.features.find((feature) => feature.feature === 'instant_replay').selections, 1);
    assert.equal(report.basic_directors >= 3, true); // Includes the registered USER with an explicit access grant.
    await db.exec('reset role');
    const paidUser = '11111111-1111-4111-8111-111111111111';
    await db.query("insert into public.stripe_customers(user_id, stripe_customer_id, livemode) values ($1, 'cus_analytics', false)", [paidUser]);
    await db.exec(`set role authenticated;
      select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);`);
    await assert.rejects(db.query(`select public.admin_set_director_complimentary_tier($1, 'PRO', 'BASIC', 'BASIC')`, [paidUser]), /synchronized/);
    await db.exec('reset role');
    const snapshot = [{
      id: 'sub_analytics', customer: 'cus_analytics', price_id: 'price_fixture', tier: 'PRO_PLUS', status: 'trialing',
      current_period_start: 1700000000, current_period_end: 4102444800, cancel_at_period_end: false,
      cancel_at: null, canceled_at: null, livemode: false, entitled: true
    }];
    const applyWebhook = async (id, entries) => {
      const generation = (await db.query("select * from public.stripe_reserve_sync('cus_analytics',false)")).rows[0].generation;
      const event = { id, type: 'invoice.paid', created: 1700000000, livemode: false, customer: 'cus_analytics' };
      return db.query("select public.stripe_apply_sync($1,'cus_analytics',$2,false,$3::jsonb,$4::jsonb,'webhook')",
        [paidUser, generation, JSON.stringify(entries), JSON.stringify(event)]);
    };
    await applyWebhook('evt_trial', snapshot);
    assert.equal((await db.query("select count(*)::int as count from public.director_conversion_events where event_name='subscription_activated'")).rows[0].count, 0);
    await applyWebhook('evt_paid', [{ ...snapshot[0], status: 'active' }]);
    await applyWebhook('evt_renewed', [{ ...snapshot[0], status: 'active' }]);
    await db.exec(`set role authenticated;
      select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);`);
    const changed = await db.query(`select public.admin_set_director_complimentary_tier($1, 'PRO', 'BASIC', 'PRO_PLUS') as tier`, [paidUser]);
    assert.equal(changed.rows[0].tier, 'PRO_PLUS');
    await assert.rejects(db.query(`select public.admin_set_director_complimentary_tier($1, 'BASIC', 'PRO', 'BASIC')`, [paidUser]), /changed/);
    await db.exec('reset role');
    assert.deepEqual((await db.query(`select baseline_tier, verified_paid_tier, last_applied_tier
      from public.stripe_customers where user_id=$1`, [paidUser])).rows[0],
      { baseline_tier: 'PRO', verified_paid_tier: 'PRO_PLUS', last_applied_tier: 'PRO_PLUS' });
    await applyWebhook('evt_canceled', [{ ...snapshot[0], status: 'canceled', entitled: false }]);
    assert.equal((await db.query('select tier from public.profiles where id=$1', [paidUser])).rows[0].tier, 'PRO');
    await applyWebhook('evt_restored', [{ ...snapshot[0], status: 'active' }]);
    assert.equal((await db.query('select tier from public.profiles where id=$1', [paidUser])).rows[0].tier, 'PRO_PLUS');
    assert.equal((await db.query("select count(*)::int as count from public.director_conversion_events where event_name='subscription_activated'")).rows[0].count, 1);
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

    await db.exec(`reset role;
      update public.profiles set tier = 'PRO_PLUS'
      where id = '11111111-1111-4111-8111-111111111111';
      set role authenticated;
      select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);`);
    const publish = (tournamentId) => db.query(
      'select * from public.publish_tdtv_broadcast($1::jsonb)',
      [JSON.stringify({
        tournament_id: tournamentId,
        channel_id: 'channel-fixture',
        channel_number: '01',
        title: tournamentId,
        scheduled_start_at: new Date().toISOString()
      })]
    );
    await assert.rejects(db.query('select * from public.publish_tdtv_broadcast($1::jsonb)', [JSON.stringify({
      tournament_id: 'reserved-standard', channel_id: 'channel-fixture', channel_number: '00',
      title: 'Reserved', scheduled_start_at: new Date().toISOString()
    })]), /reserved for the system lobby/);
    for (const [label, channelNumber] of [['numeric-zero', 0], ['padded-zero', '000']]) {
      await assert.rejects(db.query('select * from public.publish_tdtv_broadcast($1::jsonb)', [JSON.stringify({
        tournament_id: `channel-number-${label}`, channel_id: 'channel-fixture', channel_number: channelNumber,
        title: `Channel number ${label}`, scheduled_start_at: new Date().toISOString()
      })]), /reserved for the system lobby/);
    }
    for (const [label, channelNumber] of [['omitted', undefined], ['null', null], ['blank', '']]) {
      await db.exec('begin');
      const resolved = (await db.query('select * from public.publish_tdtv_broadcast($1::jsonb)', [JSON.stringify({
        tournament_id: `channel-number-${label}`, channel_id: 'channel-fixture', channel_number: channelNumber,
        title: `Channel number ${label}`, scheduled_start_at: new Date().toISOString()
      })])).rows[0];
      assert.equal(resolved.channel_number, '01');
      await db.exec('rollback');
    }
    await db.exec('reset role');
    await assert.rejects(db.exec(`insert into public.tdtv_broadcasts
      (owner_id, tournament_id, channel_id, title, scheduled_start_at)
      values ('11111111-1111-4111-8111-111111111111', 'default-number', 'channel-default', 'Default number', now())`),
    /reserved for the system lobby/);
    await assert.rejects(db.exec(`insert into public.tdtv_broadcasts
      (owner_id, tournament_id, channel_id, channel_number, title, scheduled_start_at)
      values ('11111111-1111-4111-8111-111111111111', 'null-number', 'channel-null', null, 'Null number', now())`),
    /does not match a permanent owned channel assignment/);
    await db.exec('set role authenticated');
    await publish('broadcast-reuse-old');
    const firstBroadcast = (await db.query(
      `select * from public.get_my_tdtv_broadcasts() where tournament_id = 'broadcast-reuse-old'`
    )).rows[0];
    const liveBroadcast = (await db.query(
      'select * from public.update_tdtv_broadcast_session($1, $2, $3, $4, $5)',
      [firstBroadcast.broadcast_id, firstBroadcast.relay_session_id, 'channel-fixture', 'LIVE', firstBroadcast.updated_at]
    )).rows[0];
    const postComment = (id, broadcastId) => db.query(
      'select * from public.post_tdtv_comment($1, $2, $3, $4)',
      [id, broadcastId, 'Ignored', 'Hello']
    );
    await postComment('66666666-6666-4666-8666-666666666666', firstBroadcast.broadcast_id);
    await assert.rejects(postComment('77777777-7777-4777-8777-777777777777', 'channel-fixture'), /live broadcast/);
    await db.query(
      'select * from public.update_tdtv_broadcast_session($1, $2, $3, $4, $5)',
      [firstBroadcast.broadcast_id, firstBroadcast.relay_session_id, 'channel-fixture', 'ENDED', liveBroadcast.updated_at]
    );
    assert.equal((await db.query('select count(*)::int as count from public.tdtv_comments where tournament_id = $1',
      [firstBroadcast.broadcast_id])).rows[0].count, 0);
    await assert.rejects(postComment('66666666-6666-4666-8666-666666666666', firstBroadcast.broadcast_id), /live broadcast/);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as count from public.tdtv_comment_rooms where tournament_id = $1',
      [firstBroadcast.broadcast_id])).rows[0].count, 0);
    await db.exec('set role authenticated');
    await publish('broadcast-reuse-new');
    const reusedBroadcast = (await db.query(
      `select * from public.get_my_tdtv_broadcasts() where tournament_id = 'broadcast-reuse-new'`
    )).rows[0];
    assert.equal(reusedBroadcast.status, 'SCHEDULED');
    assert.equal(
      (await db.query(`select count(*)::int as count from public.get_my_tdtv_broadcasts()
        where channel_id = 'channel-fixture'`)).rows[0].count,
      2
    );
    await assert.rejects(publish('broadcast-reuse-active-conflict'), /channel already has an active broadcast/);
    const startedBroadcast = (await db.query(
      'select * from public.update_tdtv_broadcast_session($1, $2, $3, $4, $5)',
      [reusedBroadcast.broadcast_id, reusedBroadcast.relay_session_id, 'channel-fixture', 'LIVE', reusedBroadcast.updated_at]
    )).rows[0];
    assert.equal(startedBroadcast.tournament_id, 'broadcast-reuse-new');
    assert.notEqual(startedBroadcast.broadcast_id, firstBroadcast.broadcast_id);
    assert.equal((await db.query('select count(*)::int as count from public.tdtv_comments where tournament_id = $1',
      [startedBroadcast.broadcast_id])).rows[0].count, 0);
    await postComment('77777777-7777-4777-8777-777777777777', startedBroadcast.broadcast_id);
    assert.equal(
      (await db.query(`select status from public.get_my_tdtv_broadcasts()
        where tournament_id = 'broadcast-reuse-old'`)).rows[0].status,
      'ENDED'
    );

    const goLive = (tournamentId, title = tournamentId) => db.query(
      'select * from public.go_live_tdtv_broadcast($1::jsonb)',
      [JSON.stringify({
        tournament_id: tournamentId,
        channel_id: 'channel-fixture',
        channel_number: '01',
        title,
        scheduled_start_at: new Date().toISOString()
      })]
    );
    await assert.rejects(goLive('invalid-replacement', ''), /valid channel, tournament, title/);
    assert.equal(
      (await db.query(`select status from public.get_my_tdtv_broadcasts()
        where tournament_id = 'broadcast-reuse-new'`)).rows[0].status,
      'LIVE'
    );
    const replacement = (await goLive('broadcast-handoff')).rows[0];
    assert.equal(replacement.status, 'LIVE');
    assert.notEqual(replacement.broadcast_id, startedBroadcast.broadcast_id);
    assert.equal((await db.query('select count(*)::int as count from public.tdtv_comments where tournament_id = $1',
      [replacement.broadcast_id])).rows[0].count, 0);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as count from public.tdtv_comments where tournament_id = $1',
      [startedBroadcast.broadcast_id])).rows[0].count, 0);
    await db.exec('set role authenticated');
    assert.equal(
      (await db.query(`select status from public.get_my_tdtv_broadcasts()
        where tournament_id = 'broadcast-reuse-new'`)).rows[0].status,
      'ENDED'
    );
    const authorize = (broadcast) => db.query('select public.authorize_tdtv_live_relay_session($1, $2, $3) as allowed',
      [broadcast.broadcast_id, broadcast.relay_session_id, 'channel-fixture']);
    assert.equal((await authorize(startedBroadcast)).rows[0].allowed, false);
    assert.equal((await authorize(replacement)).rows[0].allowed, true);
    await assert.rejects(db.query('select public.heartbeat_tdtv_broadcast_session($1, $2, $3)',
      [startedBroadcast.broadcast_id, startedBroadcast.relay_session_id, 'channel-fixture']), /replaced or ended/);
    await assert.rejects(db.query('select * from public.update_tdtv_broadcast_session($1, $2, $3, $4, $5)',
      [startedBroadcast.broadcast_id, startedBroadcast.relay_session_id, 'channel-fixture', 'ENDED', startedBroadcast.updated_at]), /replaced or ended/);
    await db.query('select public.heartbeat_tdtv_broadcast_session($1, $2, $3)',
      [replacement.broadcast_id, replacement.relay_session_id, 'channel-fixture']);
    const restarted = (await goLive('broadcast-handoff')).rows[0];
    assert.equal(restarted.broadcast_id, replacement.broadcast_id);
    assert.notEqual(restarted.relay_session_id, replacement.relay_session_id);
    assert.equal((await authorize(replacement)).rows[0].allowed, false);
    assert.equal((await authorize(restarted)).rows[0].allowed, true);
    assert.equal((await db.query(`select relay_session_id from public.get_tdtv_broadcast_directory()
      where channel_id = 'channel-fixture'`)).rows[0].relay_session_id, restarted.relay_session_id);
    await assert.rejects(db.query('select public.heartbeat_tdtv_broadcast_session($1, $2, $3)',
      [replacement.broadcast_id, replacement.relay_session_id, 'channel-fixture']), /replaced or ended/);
    await assert.rejects(db.query('select * from public.update_tdtv_broadcast_session($1, $2, $3, $4, $5)',
      [replacement.broadcast_id, replacement.relay_session_id, 'channel-fixture', 'ENDED', restarted.updated_at]),
    /replaced or ended/);
    assert.equal((await db.query(`select has_function_privilege(
      'authenticated', 'public.authorize_tdtv_live_relay(text)', 'execute') as allowed`)).rows[0].allowed, false);
    await db.exec(`select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);`);
    await assert.rejects(goLive('other-director'), /belongs to another account/);
    await db.exec(`select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);`);
    assert.equal((await authorize(restarted)).rows[0].allowed, true);
    await postComment('88888888-8888-4888-8888-888888888888', restarted.broadcast_id);
    await db.exec('reset role');
    await db.query("update public.tdtv_broadcasts set heartbeat_at = now() - interval '91 seconds' where broadcast_id = $1",
      [restarted.broadcast_id]);
    await db.exec('set role authenticated');
    assert.equal((await db.query('select count(*)::int as count from public.tdtv_comments where tournament_id = $1',
      [restarted.broadcast_id])).rows[0].count, 0);
    await assert.rejects(postComment('99999999-9999-4999-8999-999999999999', restarted.broadcast_id), /live broadcast/);
    await db.exec('reset role');
    await db.query('update public.tdtv_broadcasts set heartbeat_at = now() where broadcast_id = $1',
      [restarted.broadcast_id]);
    assert.equal((await db.query('select count(*)::int as count from public.tdtv_comments where tournament_id = $1',
      [restarted.broadcast_id])).rows[0].count, 0);
    await db.exec('set role authenticated');
    await postComment('99999999-9999-4999-8999-999999999999', restarted.broadcast_id);
    const standby = (await db.query('select * from public.update_tdtv_broadcast_session($1, $2, $3, $4, $5)',
      [restarted.broadcast_id, restarted.relay_session_id, 'channel-fixture', 'STANDBY', restarted.updated_at])).rows[0];
    assert.equal(standby.status, 'STANDBY');
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as count from public.tdtv_comments where tournament_id = $1',
      [restarted.broadcast_id])).rows[0].count, 0);
    await db.exec('set role authenticated');
    const afterStandby = (await goLive('broadcast-after-standby')).rows[0];
    assert.equal(afterStandby.status, 'LIVE');
    assert.equal((await db.query(`select status from public.get_my_tdtv_broadcasts()
      where tournament_id = 'broadcast-handoff'`)).rows[0].status, 'ENDED');
    await db.query('select * from public.update_tdtv_broadcast_session($1, $2, $3, $4, $5)',
      [afterStandby.broadcast_id, afterStandby.relay_session_id, 'channel-fixture', 'ENDED', afterStandby.updated_at]);
    await publish('broadcast-scheduled');
    const afterScheduled = (await goLive('broadcast-after-scheduled')).rows[0];
    assert.equal(afterScheduled.status, 'LIVE');
    assert.equal((await db.query(`select status from public.get_my_tdtv_broadcasts()
      where tournament_id = 'broadcast-scheduled'`)).rows[0].status, 'ENDED');
    await db.query('select * from public.publish_tdtv_broadcast($1::jsonb)', [JSON.stringify({
      tournament_id: 'admin-assignment', channel_id: 'channel-source', channel_number: '02',
      title: 'Assignment test', scheduled_start_at: new Date().toISOString()
    })]);
    const assignment = (await db.query(`select * from public.get_my_tdtv_broadcasts()
      where tournament_id = 'admin-assignment'`)).rows[0];
    const assign = (id, number, timestamp = `(select updated_at from public.get_tdtv_broadcast_directory() where broadcast_id = '${assignment.broadcast_id}')`) =>
      db.query(`select public.admin_assign_tdtv_broadcast($1, $2, $3, ${timestamp})`, [assignment.broadcast_id, id, number]);
    await assert.rejects(assign('channel-target', '03'), /administrator required/);
    await db.exec(`select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);`);
    await assert.rejects(assign('channel-fixture', '01'), /already has an active broadcast/);
    await assert.rejects(assign('other-channel', '1'), /channel number is already in use/);
    await assert.rejects(assign('channel-target', '03', "'2000-01-01'::timestamptz"), /changed elsewhere/);
    await assert.rejects(assign('channel-00-loop', '03'), /valid broadcast channel/);
    await assert.rejects(assign('channel-target', '00'), /valid broadcast channel/);
    await assign('channel-target', '03');
    const directoryEntry = (await db.query(`select channel_id, channel_number from public.get_tdtv_broadcast_directory()
      where broadcast_id = $1`, [assignment.broadcast_id])).rows[0];
    assert.deepEqual(directoryEntry, { channel_id: 'channel-target', channel_number: '03' });
    assert.equal((await db.query(`select count(*)::int as count from public.platform_admin_audit_events
      where action = 'broadcast_channel_assigned' and entity_id = $1`, [assignment.broadcast_id])).rows[0].count, 1);
    await db.exec(`select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);`);
    const moved = (await db.query(`select * from public.get_my_tdtv_broadcasts()
      where tournament_id = 'admin-assignment'`)).rows[0];
    assert.equal(moved.admin_assigned_channel, true);
    await assert.rejects(db.query(`select public.publish_tdtv_broadcast(
      jsonb_build_object('tournament_id', 'admin-assignment', 'channel_id', 'channel-source',
        'channel_number', '02', 'title', 'Assignment test', 'scheduled_start_at', now(),
        'expected_updated_at', updated_at))
      from public.get_my_tdtv_broadcasts() where broadcast_id = $1`, [assignment.broadcast_id]),
    /assigned by the platform administrator/);
    const movedLive = (await db.query('select * from public.go_live_tdtv_broadcast($1::jsonb)', [JSON.stringify({
      tournament_id: 'admin-assignment', channel_id: 'channel-target', channel_number: '03',
      title: 'Assignment test', scheduled_start_at: new Date().toISOString()
    })])).rows[0];
    assert.equal(movedLive.channel_id, 'channel-target');
    assert.equal(movedLive.status, 'LIVE');
    await db.exec(`select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);`);
    await assert.rejects(assign('channel-another', '04'), /director must stop the live broadcast/);

    await db.exec(`reset role;
      alter table public.tournaments add column if not exists name text not null default 'Fixture';
      alter table public.tournaments add column if not exists seeding_method text not null default 'ENTERED';
      alter table public.tournaments add column if not exists table_count integer not null default 0;
      alter table public.tournaments add column if not exists entry_fee numeric not null default 0;
      alter table public.tournaments add column if not exists green_fee numeric not null default 0;
      alter table public.tournaments add column if not exists updated_at timestamptz not null default now();
      alter table public.tournament_players add column if not exists display_name text;
      alter table public.tournament_players add column if not exists seed integer;
      alter table public.tournament_players add column if not exists wins integer;
      alter table public.tournament_players add column if not exists losses integer;
      alter table public.tournament_players add column if not exists eliminated boolean;
      set role authenticated;
      select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);`);
    const standaloneId = '77777777-1111-4111-8111-111111111111';
    const matchDetails = {
      title: '', venue: 'Hall', city: 'Austin', state: 'TX',
      scheduledStart: '2027-01-01T12:00:00Z', gameType: '9-Ball', payout: 'private payout',
      players: [{ name: 'Alice', comment: '', raceTo: 1 }, { name: 'Bob', comment: '', raceTo: 3 }],
      breakFormat: 'WINNER', openingBreaker: 0
    };
    await db.query('select public.create_standalone_match($1, $2, $3::jsonb)',
      [standaloneId, '77777777-2222-4222-8222-222222222222', JSON.stringify(matchDetails)]);
    const standalonePayload = JSON.stringify({
      tournament_id: standaloneId, channel_id: 'channel-fixture', channel_number: '01',
      title: 'Alice vs. Bob', venue_name: 'Hall', format: '9-Ball',
      scheduled_start_at: matchDetails.scheduledStart, public_info: { now: 'Alice vs. Bob' }
    });
    await assert.rejects(db.query('select * from public.go_live_standalone_match($1::jsonb)', [JSON.stringify({
      tournament_id: standaloneId, channel_id: 'channel-fixture', channel_number: '00',
      title: 'Alice vs. Bob', venue_name: 'Hall', format: '9-Ball',
      scheduled_start_at: matchDetails.scheduledStart
    })]), /reserved for the system lobby/);
    const startStandalone = () => db.query('select * from public.go_live_standalone_match($1::jsonb)', [standalonePayload]);
    const standaloneLive = (await startStandalone()).rows[0];
    const retryLive = (await startStandalone()).rows[0];
    assert.equal(standaloneLive.tournament_id, standaloneId);
    assert.equal(standaloneLive.status, 'LIVE');
    assert.equal(retryLive.broadcast_id, standaloneLive.broadcast_id);
    assert.equal(retryLive.relay_session_id, standaloneLive.relay_session_id);
    assert.equal((await authorize(standaloneLive)).rows[0].allowed, true);
    await db.query('select public.report_tournament_camera_presence($1, $2, 1)',
      [standaloneId, '77777777-3333-4333-8333-333333333333']);
    const liveDirectory = (await db.query('select * from public.get_tdtv_broadcast_directory() where broadcast_id = $1',
      [standaloneLive.broadcast_id])).rows[0];
    assert.equal(liveDirectory.camera_available, true);
    assert.ok(!JSON.stringify(liveDirectory).includes('private payout'));
    await db.query('select public.mutate_standalone_match($1, $2, 1, $3::jsonb)',
      [standaloneId, '77777777-4444-4444-8444-444444444444', JSON.stringify({ action: 'SCORE', player: 0, delta: 1 })]);
    await db.query('select public.mutate_standalone_match($1, $2, 2, $3::jsonb)',
      [standaloneId, '77777777-5555-4555-8555-555555555555', JSON.stringify({ action: 'CONFIRM_WINNER' })]);
    assert.equal((await authorize(standaloneLive)).rows[0].allowed, true);
    const end = (await db.query('select * from public.update_tdtv_broadcast_session($1, $2, $3, $4, $5)',
      [standaloneLive.broadcast_id, standaloneLive.relay_session_id, 'channel-fixture', 'ENDED', standaloneLive.updated_at])).rows[0];
    assert.equal(end.status, 'ENDED');
    assert.equal((await authorize(standaloneLive)).rows[0].allowed, false);
    const snapshotId = '77777777-6666-4666-8666-666666666666';
    const playerIds = ['77777777-7777-4777-8777-777777777777', '77777777-8888-4888-8888-888888888888'];
    const bracketId = '77777777-9999-4999-8999-999999999999';
    const standaloneSnapshot = {
      id: snapshotId, name: 'Alice vs. Bob', eventType: 'STANDALONE_MATCH', format: 'SINGLE_ELIMINATION',
      status: 'READY', seedingMethod: 'ENTERED', tableCount: 1, isTemplate: false, bracketGenerated: true,
      players: playerIds.map((id, i) => ({ id, displayName: matchDetails.players[i].name,
        seed: i + 1, wins: 0, losses: 0, eliminated: false })),
      matches: [{ id: bracketId, round: 1, slot: 0, entrants: playerIds, state: 'PENDING',
        winnerId: null, loserId: null, result: null }],
      tableAssignments: { '1': bracketId }, standaloneDetails: matchDetails
    };
    const savedSnapshot = (await db.query('select public.save_director_tournament($1,$2,0,$3::jsonb,false) as result',
      ['11111111-1111-4111-8111-111111111111', snapshotId, JSON.stringify(standaloneSnapshot)])).rows[0].result;
    assert.equal(savedSnapshot.status, 'saved');
    assert.equal(savedSnapshot.snapshot.matches[0].state, 'READY');
    await db.query('select public.mutate_standalone_match($1,$2,1,$3::jsonb)',
      [snapshotId, '77777777-aaaa-4aaa-8aaa-aaaaaaaaaaaa', JSON.stringify({ action: 'SCORE', player: 0, delta: 1 })]);
  } finally {
    await db.close();
  }
});
