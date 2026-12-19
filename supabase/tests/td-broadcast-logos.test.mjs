import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('director defaults are copied per tournament and only published logos are public', async () => {
  const db = new PGlite();
  const director = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const viewer = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const image = `${director}/11111111-1111-4111-8111-111111111111.png`;
  const replacement = `${director}/22222222-2222-4222-8222-222222222222.webp`;
  const broadcast = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema storage;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function public.director_server_entitled(p_user_id uuid, p_feature text)
        returns boolean language sql stable as $$
          select p_user_id in ('${director}'::uuid, '${other}'::uuid) and p_feature = 'tournament.basic'
        $$;
      create table public.tdtv_broadcasts (broadcast_id uuid, owner_id uuid, tournament_id text);
      create table public.tdtv_broadcast_directory (broadcast_id uuid);
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (bucket_id text, name text);
      alter table storage.objects enable row level security;
      create function storage.foldername(text) returns text[] language sql immutable as $$ select string_to_array($1, '/') $$;
      grant usage on schema public, auth, storage to anon, authenticated;
      grant select, insert on storage.objects to authenticated;
      insert into auth.users values ('${director}'), ('${other}'), ('${viewer}');
    `);
    await db.exec(await readFile(new URL('../migrations/20261219170000_td_broadcast_logos.sql', import.meta.url), 'utf8'));
    await db.exec(`
      set role authenticated;
      select set_config('request.jwt.claim.sub', '${director}', false);
      insert into public.td_broadcast_logos values ('${director}', '', '${image}', null);
      select * from public.initialize_td_broadcast_logos('tournament-one');
      update public.td_broadcast_logos set top_center_path = '${replacement}' where tournament_id = '';
      select * from public.initialize_td_broadcast_logos('tournament-two');
      select * from public.initialize_td_broadcast_logos('tournament-one');
    `);
    const logos = (await db.query('select tournament_id, top_center_path from public.td_broadcast_logos order by tournament_id')).rows;
    assert.deepEqual(logos, [
      { tournament_id: '', top_center_path: replacement },
      { tournament_id: 'tournament-one', top_center_path: image },
      { tournament_id: 'tournament-two', top_center_path: replacement }
    ]);
    await assert.rejects(db.exec(`update public.td_broadcast_logos set top_center_path = '${other}/11111111-1111-4111-8111-111111111111.png' where tournament_id = ''`), /check constraint/);
    await assert.rejects(db.exec(`insert into storage.objects values ('td-broadcast-logos', '${other}/11111111-1111-4111-8111-111111111111.png')`), /row-level security/);
    await db.exec(`insert into storage.objects values ('td-broadcast-logos', '${image}')`);
    await db.exec(`select set_config('request.jwt.claim.sub', '${other}', false)`);
    assert.equal((await db.query('select count(*)::int as count from public.td_broadcast_logos')).rows[0].count, 0);
    await db.exec(`select set_config('request.jwt.claim.sub', '${viewer}', false)`);
    await assert.rejects(db.exec("select * from public.initialize_td_broadcast_logos('viewer')"), /row-level security/);
    await db.exec(`
      reset role;
      insert into public.tdtv_broadcasts values ('${broadcast}', '${director}', 'tournament-one');
      insert into public.tdtv_broadcast_directory values ('${broadcast}');
      set role anon;
    `);
    assert.deepEqual((await db.query(`select * from public.get_tdtv_broadcast_logos('${broadcast}')`)).rows,
      [{ top_center_path: image, bottom_right_path: null }]);
    await db.exec(`reset role; delete from public.tdtv_broadcast_directory; set role anon`);
    assert.equal((await db.query(`select * from public.get_tdtv_broadcast_logos('${broadcast}')`)).rows.length, 0);
  } finally {
    await db.close();
  }
});
