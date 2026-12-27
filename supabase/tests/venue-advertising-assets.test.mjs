import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('only service-validated images can be stored and assigned to venue advertising', async () => {
  const db = new PGlite();
  const venue = '11111111-1111-4111-8111-111111111111';
  const path = `${venue}/22222222-2222-4222-8222-222222222222.png`;
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema storage;
      create table public.venues(id uuid primary key);
      create table public.venue_advertising_branding(venue_id uuid, logo_path text);
      create table public.venue_advertising_placements(venue_id uuid, placement_id text, desktop_path text, mobile_path text);
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema public, storage to authenticated;
      grant select, insert on storage.objects to authenticated;
      grant insert on public.venue_advertising_branding, public.venue_advertising_placements to authenticated;
      create policy venue_manager_uploads_advertising_assets on storage.objects for insert to authenticated with check (true);
      create policy public_reads_venue_advertising_assets on storage.objects for select to anon, authenticated using (true);
      insert into public.venues values ('${venue}');
      insert into storage.buckets values ('venue-advertising','venue-advertising',true,2097152,array['image/png']);
    `);
    await db.exec(await readFile(new URL('../migrations/20261226100000_validate_venue_advertising_assets.sql', import.meta.url), 'utf8'));
    await db.exec('set role authenticated');
    await assert.rejects(db.exec(`insert into storage.objects values ('venue-advertising-validated','${path}')`), /row-level security/);
    await assert.rejects(db.exec(`insert into storage.objects values ('venue-advertising','${path}')`), /row-level security/);
    await assert.rejects(db.exec(`insert into public.venue_advertising_placements values ('${venue}','TDTV-08','${path}',null)`), /validated desktop/);
    await db.exec(`reset role; insert into public.venue_advertising_validated_assets values ('${path}','${venue}','TDTV-08','desktop',970,90); set role authenticated`);
    await assert.rejects(db.exec(`insert into public.venue_advertising_placements values ('${venue}','TDTV-03','${path}',null)`), /validated desktop/);
    await assert.rejects(db.exec(`insert into public.venue_advertising_branding values ('${venue}','${path}')`), /validated venue logo/);
    await db.exec(`insert into public.venue_advertising_placements values ('${venue}','TDTV-08','${path}',null)`);
  } finally { await db.close(); }
});
