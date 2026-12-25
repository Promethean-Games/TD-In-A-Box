import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const migrations = [
  '20261223010000_tdtv_live_camera_availability.sql',
  '20261223020000_standalone_matches.sql',
  '20261223060000_standalone_lifecycle_compatibility.sql',
  '20261223030000_standalone_match_listing.sql',
  '20261223040000_standalone_broadcast_initiation.sql',
  '20261223050000_standalone_tournament_snapshots.sql',
  '20261224010000_tdtv_event_schedule.sql'
];

export async function buildReleaseSql() {
  const contents = await Promise.all(migrations.map(async (name) => {
    let sql = (await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8')).trim();
    const wrapped = /^begin;\s/i.test(sql);
    if (wrapped !== /\scommit;$/i.test(sql)) throw new Error(`Unexpected transaction wrapper: ${name}`);
    if (wrapped) sql = sql.replace(/^begin;\s*/i, '').replace(/\s*commit;$/i, '');
    return `-- ${name}\n${sql}`;
  }));
  const versions = migrations.map((name) => {
    const [, version, label] = /^(\d{14})_(.+)\.sql$/.exec(name) ?? [];
    if (!version) throw new Error(`Invalid migration filename: ${name}`);
    return `('${version}', '${label}')`;
  });
  return `begin;
set local lock_timeout = '10s';
lock table public.tournaments, public.tournament_players, public.tdtv_broadcasts,
  public.tdtv_broadcast_directory in access exclusive mode;
do $$
declare expected record;
begin
  if to_regclass('public.standalone_matches') is not null
    or to_regclass('public.tdtv_event_schedule') is not null
    or exists (select 1 from information_schema.columns where table_schema='public'
      and table_name='tournaments' and column_name='event_type')
    or exists (select 1 from supabase_migrations.schema_migrations
      where version in (${migrations.map((name) => `'${name.slice(0, 14)}'`).join(', ')}))
  then raise exception 'Release objects or migration versions already exist; stop and reconcile.'; end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='tournaments'
    and policyname='owners_and_platform_admins_can_manage_tournaments' and cmd='ALL'
    and roles = array['authenticated']::name[])
  then raise exception 'Unexpected tournament policy; stop and reconcile.'; end if;
  for expected in select * from (values
    ('public.get_tdtv_broadcast_directory()', 'bddc8dc21bca35a37f77cd92c32d64c0'),
    ('public.end_completed_tournament_broadcast()', '7046f29c5208e40eb8493005c2f0af07'),
    ('public.save_director_tournament(uuid,uuid,bigint,jsonb,boolean)', 'd753635a34f0e9b6829946b3c454c3e7'),
    ('public.is_platform_admin_user()', 'fc719a7828cb39e1775d8ed4899f4c5f'),
    ('public.director_server_entitled(uuid,text)', '0f88ea12c374020d66a447a8e73b2f65'),
    ('public.go_live_tdtv_broadcast(jsonb)', '060421cfc0910975317236d61f8e9d99')
  ) as functions(signature, fingerprint) loop
    if to_regprocedure(expected.signature) is null or
      md5(pg_get_functiondef(to_regprocedure(expected.signature))) <> expected.fingerprint then
      raise exception 'Production function changed: %; stop and reconcile.', expected.signature;
    end if;
  end loop;
  if to_regprocedure('public.reject_completed_tournament_broadcast()') is not null
    or not exists (select 1 from pg_publication where pubname='supabase_realtime')
  then raise exception 'Unexpected lifecycle or Realtime configuration; stop and reconcile.'; end if;
end $$;
${contents.join('\n\n')}
insert into supabase_migrations.schema_migrations(version, name) values
  ${versions.join(',\n  ')};
commit;
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = process.argv[2];
  if (!output) throw new Error('Provide a new output file outside the repository.');
  await writeFile(output, await buildReleaseSql(), { flag: 'wx', mode: 0o600 });
  console.log('Prepared local release SQL. No database was contacted.');
}
