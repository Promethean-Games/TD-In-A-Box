import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('Venue portal scopes managers, profile edits, event history, and Venue subscription access', async () => {
  const db = new PGlite();
  const manager = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherManager = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const admin = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const visitor = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const venue = '11111111-1111-4111-8111-111111111111';
  const otherVenue = '22222222-2222-4222-8222-222222222222';
  const migration = await readFile(new URL('../migrations/20261227010000_venue_manager_portal.sql', import.meta.url), 'utf8');
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create type public.account_status as enum ('ACTIVE', 'INACTIVE', 'SUSPENDED');
      create type public.subscription_tier as enum ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE');
      create type public.user_role as enum ('PLATFORM_ADMIN', 'VENUE_ADMIN', 'TD', 'USER');
      create table auth.users(id uuid primary key, banned_until timestamptz);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.profiles(
        id uuid primary key, role public.user_role, tier public.subscription_tier,
        status public.account_status, venue_ids text[]
      );
      create table public.venues(
        id uuid primary key, name text not null, slug text not null unique,
        contact_email text, status public.account_status, region text, updated_at timestamptz default now()
      );
      create table public.stripe_subscriptions(
        user_id uuid, tier public.subscription_tier, status text, current_period_end timestamptz
      );
      create table public.director_access_grants(user_id uuid primary key);
      create table public.tournaments(
        id text primary key, owner_id uuid, event_type text, status text, is_template boolean,
        sync_snapshot jsonb, sync_deleted_at timestamptz, created_at timestamptz default now(),
        updated_at timestamptz default now()
      );
      create table public.venue_advertising_events(
        tournament_id text primary key, venue_id uuid, manager_id uuid
      );
      create function public.is_platform_admin_user() returns boolean language sql stable as $$
        select auth.uid() = '${admin}'::uuid
      $$;
      create function public.venue_advertising_manager(p_venue uuid, p_user uuid)
      returns boolean language sql stable security definer set search_path = public, pg_temp as $$
        select exists (
          select 1 from public.profiles p join public.venues v on v.id = p_venue
          where p.id = p_user and p.role = 'VENUE_ADMIN' and p.status = 'ACTIVE'
            and p.tier = 'VENUE' and v.status = 'ACTIVE' and p_venue::text = any(p.venue_ids)
            and exists (select 1 from public.stripe_subscriptions s
              where s.user_id = p.id and s.tier = 'VENUE'
                and s.status in ('active', 'trialing') and s.current_period_end > now())
        )
      $$;
      create function public.director_server_entitled(uuid, text)
      returns boolean language sql stable as $$ select false $$;
      insert into auth.users values
        ('${manager}', null), ('${otherManager}', null), ('${admin}', null), ('${visitor}', null);
      insert into public.venues values
        ('${venue}', 'Fixture Hall', 'fixture-hall', 'contact@example.invalid', 'ACTIVE', 'Midwest', now()),
        ('${otherVenue}', 'Other Hall', 'other-hall', null, 'ACTIVE', 'West', now());
      insert into public.profiles values
        ('${manager}', 'VENUE_ADMIN', 'VENUE', 'ACTIVE', array['${venue}']),
        ('${otherManager}', 'VENUE_ADMIN', 'VENUE', 'ACTIVE', array['${venue}']),
        ('${visitor}', 'USER', 'BASIC', 'ACTIVE', '{}'),
        ('${admin}', 'PLATFORM_ADMIN', 'PRO_PLUS', 'ACTIVE', '{}');
      insert into public.stripe_subscriptions values
        ('${manager}', 'VENUE', 'active', now() + interval '1 day'),
        ('${otherManager}', 'VENUE', 'trialing', now() + interval '1 day');
      insert into public.tournaments(id, owner_id, event_type, status, is_template, sync_snapshot) values
        ('manager-event', '${manager}', 'STANDARD', 'ACTIVE', false,
          '{"id":"manager-event","name":"Manager Event","eventType":"STANDARD","status":"ACTIVE","players":[],"matches":[]}'),
        ('other-event', '${otherManager}', 'STANDALONE_MATCH', 'COMPLETED', false,
          '{"id":"other-event","name":"Other Match","eventType":"STANDALONE_MATCH","status":"COMPLETED","players":[],"matches":[]}');
      insert into public.venue_advertising_events values
        ('manager-event', '${venue}', '${manager}'),
        ('other-event', '${venue}', '${otherManager}');
      grant usage on schema public, auth to anon, authenticated, service_role;
    `);
    await db.exec(migration);

    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${manager}', false)`);
    const venues = (await db.query('select public.list_venue_portal_venues() as rows')).rows[0].rows;
    assert.equal(venues.length, 1);
    assert.equal(venues[0].can_manage, true);
    const events = (await db.query(`select public.list_venue_portal_events('${venue}') as rows`)).rows[0].rows;
    assert.equal(events.length, 2);
    assert.equal(events.find((event) => event.id === 'manager-event').can_manage, true);
    assert.equal(events.find((event) => event.id === 'other-event').can_manage, false);
    await db.query(`select public.update_venue_portal_profile('${venue}', 'Updated Hall', 'new@example.invalid', 'North')`);
    await db.exec('reset role');
    assert.deepEqual(
      (await db.query(`select name, contact_email, region from public.venues where id = '${venue}'`)).rows[0],
      { name: 'Updated Hall', contact_email: 'new@example.invalid', region: 'North' }
    );
    await db.exec('set role authenticated');
    await assert.rejects(
      db.query(`select public.update_venue_portal_profile('${otherVenue}', 'Unauthorized', null, null)`),
      /authorized Venue Manager/
    );

    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${otherManager}', false)`);
    const otherEvents = (await db.query(`select public.list_venue_portal_events('${venue}') as rows`)).rows[0].rows;
    assert.equal(otherEvents.find((event) => event.id === 'manager-event').can_manage, false);
    assert.equal(otherEvents.find((event) => event.id === 'other-event').can_manage, true);
    await assert.rejects(
      db.query(`select public.list_venue_portal_events('${otherVenue}')`),
      /event history access denied/
    );

    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${visitor}', false)`);
    assert.deepEqual((await db.query('select public.list_venue_portal_venues() as rows')).rows[0].rows, []);
    await assert.rejects(
      db.query(`select public.list_venue_portal_events('${venue}')`),
      /event history access denied/
    );

    await db.exec(`reset role;
      update public.stripe_subscriptions set current_period_end = now() - interval '1 second' where user_id = '${manager}';
      set role authenticated; select set_config('request.jwt.claim.sub', '${manager}', false)`);
    assert.deepEqual((await db.query('select public.list_venue_portal_venues() as rows')).rows[0].rows, []);
    assert.equal(
      (await db.query(`select public.director_server_entitled('${manager}', 'tournament.basic') as allowed`)).rows[0].allowed,
      false
    );
    await assert.rejects(
      db.query(`select public.update_venue_portal_profile('${venue}', 'Expired', null, null)`),
      /authorized Venue Manager/
    );

    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${admin}', false)`);
    const adminVenues = (await db.query('select public.list_venue_portal_venues() as rows')).rows[0].rows;
    assert.equal(adminVenues.length, 2);
    assert.equal(adminVenues.every((item) => item.can_manage === false), true);
    assert.equal(
      (await db.query(`select jsonb_array_length(public.list_venue_portal_events('${venue}')) as count`)).rows[0].count,
      2
    );
  } finally {
    await db.close();
  }
});
