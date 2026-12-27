import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('venue advertising requires explicit ownership, active subscription and scoped authorization', async () => {
  const db = new PGlite();
  const manager = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const admin = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const venue = '11111111-1111-4111-8111-111111111111';
  const secondVenue = '22222222-2222-4222-8222-222222222222';
  const image = `${venue}/33333333-3333-4333-8333-333333333333.png`;
  const logo = `${venue}/55555555-5555-4555-8555-555555555555.png`;
  const broadcast = '44444444-4444-4444-8444-444444444444';
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema storage;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.venues(id uuid primary key, name text, status text);
      create table public.profiles(id uuid primary key, role text, status text, tier text, venue_ids text[]);
      create table public.stripe_subscriptions(user_id uuid, tier text, status text, current_period_end timestamptz);
      create table public.tournaments(id text primary key, owner_id uuid, venue_id uuid, event_type text, sync_deleted_at timestamptz);
      create table public.tdtv_broadcasts(broadcast_id uuid, owner_id uuid, tournament_id text);
      create table public.tdtv_broadcast_directory(broadcast_id uuid);
      create table public.test_audit(action text);
      create function public.is_platform_admin_user() returns boolean language sql stable as $$ select auth.uid() = '${admin}'::uuid $$;
      create function public.append_platform_admin_audit_event(text,text,text,text,text,text,jsonb,jsonb)
        returns void language sql as $$ insert into public.test_audit values ($2) $$;
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema public, auth, storage to anon, authenticated;
      grant select, insert on storage.objects to authenticated;
      insert into auth.users values ('${manager}'), ('${other}'), ('${admin}');
      insert into public.venues values ('${venue}', 'The Parlor Room', 'ACTIVE'), ('${secondVenue}', 'Other venue', 'ACTIVE');
      insert into public.profiles values
        ('${manager}', 'VENUE_ADMIN', 'ACTIVE', 'VENUE', array['${venue}']),
        ('${other}', 'VENUE_ADMIN', 'ACTIVE', 'VENUE', array['${secondVenue}']);
      insert into public.stripe_subscriptions values
        ('${manager}', 'VENUE', 'active', now() + interval '1 day'),
        ('${other}', 'VENUE', 'active', now() + interval '1 day');
      insert into public.tournaments values
        ('standard', '${manager}', '${venue}', 'STANDARD', null),
        ('standalone', '${manager}', '${venue}', 'STANDALONE_MATCH', null),
        ('independent', '${other}', '${venue}', 'STANDARD', null);
      insert into public.tdtv_broadcasts values ('${broadcast}', '${manager}', 'standard');
      insert into public.tdtv_broadcast_directory values ('${broadcast}');
    `);
    await db.exec(await readFile(new URL('../migrations/20261226080000_venue_advertising.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261226100000_validate_venue_advertising_assets.sql', import.meta.url), 'utf8'));
    await db.exec(`insert into public.venue_advertising_validated_assets values
      ('${image}', '${venue}', 'TDTV-08', 'desktop', 970, 90),
      ('${logo}', '${venue}', 'LOGO', 'logo', 100, 100)`);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${manager}', false)`);
    await assert.rejects(db.exec(`select public.assign_venue_advertising_event('independent', '${venue}')`), /owned, synchronized/);
    await assert.rejects(db.exec(`select public.save_venue_advertising_branding('${secondVenue}', 'Other', null, null)`), /access denied/);
    await assert.rejects(db.exec(`insert into storage.objects values ('venue-advertising', '${secondVenue}/33333333-3333-4333-8333-333333333333.png')`), /row-level security/);
    await assert.rejects(db.exec(`insert into storage.objects values ('venue-advertising', '${image}')`), /row-level security/);
    await assert.rejects(db.exec(`select public.save_venue_advertising_placement('${venue}', 'TDTV-08', '${image}', null, 'https://good.example:443@evil.example/', 'Ad', true)`), /check constraint/);
    await db.exec(`
      select public.save_venue_advertising_branding('${venue}', 'The Parlor Room', '${logo}', 'https://example.com');
      select public.save_venue_advertising_placement('${venue}', 'TDTV-08', '${image}', null, 'https://example.com', 'Parlor Room', true);
      select public.assign_venue_advertising_event('standard', '${venue}');
      select public.assign_venue_advertising_event('standalone', '${venue}');
      reset role; set role anon;
    `);
    let result = (await db.query(`select public.get_tdtv_venue_advertising('${broadcast}') as value`)).rows[0].value;
    assert.equal(result.branding.display_name, 'The Parlor Room');
    assert.equal(result.placements[0].placement_id, 'TDTV-08');
    await db.exec(`
      reset role; update public.tdtv_broadcasts set tournament_id = 'independent', owner_id = '${other}';
      set role anon;
    `);
    assert.equal((await db.query(`select public.get_tdtv_venue_advertising('${broadcast}') as value`)).rows[0].value, null);
    await db.exec(`
      reset role; update public.tdtv_broadcasts set tournament_id = 'standalone', owner_id = '${manager}';
      set role anon;
    `);
    result = (await db.query(`select public.get_tdtv_venue_advertising('${broadcast}') as value`)).rows[0].value;
    assert.equal(result.placements.length, 1);
    await db.exec(`
      reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${admin}', false);
      select public.admin_disable_venue_advertising('${venue}', 'TDTV-08', true);
      reset role; set role anon;
    `);
    result = (await db.query(`select public.get_tdtv_venue_advertising('${broadcast}') as value`)).rows[0].value;
    assert.equal(result.placements.length, 0);
    await db.exec(`
      reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${manager}', false);
      select public.save_venue_advertising_placement('${venue}', 'TDTV-08', '${image}', null, 'https://example.com', 'Parlor Room', true);
      reset role; set role anon;
    `);
    result = (await db.query(`select public.get_tdtv_venue_advertising('${broadcast}') as value`)).rows[0].value;
    assert.equal(result.placements.length, 0, 'manager cannot bypass administrator disablement');
    await db.exec(`reset role; update public.stripe_subscriptions set current_period_end = now() - interval '1 second' where user_id = '${manager}'; set role anon`);
    assert.equal((await db.query(`select public.get_tdtv_venue_advertising('${broadcast}') as value`)).rows[0].value, null);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.test_audit')).rows[0].n, 1);
  } finally { await db.close(); }
});
