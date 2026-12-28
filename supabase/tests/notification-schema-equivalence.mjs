import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const tables = [
  'tournament_notification_credentials', 'tournament_notification_acknowledgments',
  'tournament_push_subscriptions', 'tournament_push_queue'
];
const functions = [
  'delete_tournament_notification_credentials', 'issue_tournament_notification_credential',
  'revoke_tournament_notification_credential', 'get_tournament_notification_status',
  'acknowledge_tournament_notification', 'list_tournament_notification_acknowledgments',
  'revoke_tournament_push_subscription', 'save_tournament_push_subscription',
  'remove_tournament_push_subscription', 'queue_tournament_push_test',
  'queue_tournament_push_assignments', 'claim_tournament_push_jobs',
  'tournament_push_job_is_current', 'finish_tournament_push_job'
];
const quoted = (values) => values.map((value) => `'${value}'`).join(',');
const query = `
select jsonb_build_object(
  'tables', (select jsonb_agg(x order by x->>'name') from (
    select jsonb_build_object(
      'name', c.relname, 'owner', pg_get_userbyid(c.relowner), 'rls', c.relrowsecurity, 'force_rls', c.relforcerowsecurity,
      'columns', (select jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
        'notnull',a.attnotnull,'identity',a.attidentity,'default',pg_get_expr(d.adbin,d.adrelid)) order by a.attnum)
        from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
        where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
      'constraints', (select coalesce(jsonb_agg(jsonb_build_object('name',co.conname,
        'definition',pg_get_constraintdef(co.oid)) order by co.conname),'[]'::jsonb)
        from pg_constraint co where co.conrelid=c.oid),
      'indexes', (select coalesce(jsonb_agg(indexdef order by indexname),'[]'::jsonb)
        from pg_indexes where schemaname='public' and tablename=c.relname),
      'policies', (select coalesce(jsonb_agg(jsonb_build_object('name',p.policyname,'roles',p.roles,'cmd',p.cmd,
        'qual',p.qual,'check',p.with_check) order by p.policyname),'[]'::jsonb)
        from pg_policies p where p.schemaname='public' and p.tablename=c.relname),
      'anon', array[has_table_privilege('anon',c.oid,'select'),has_table_privilege('anon',c.oid,'insert'),
        has_table_privilege('anon',c.oid,'update'),has_table_privilege('anon',c.oid,'delete')],
      'authenticated', array[has_table_privilege('authenticated',c.oid,'select'),has_table_privilege('authenticated',c.oid,'insert'),
        has_table_privilege('authenticated',c.oid,'update'),has_table_privilege('authenticated',c.oid,'delete')]
    ) x from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname in (${quoted(tables)}) and c.relkind='r'
  ) t),
  'functions', (select jsonb_agg(x order by x->>'name') from (
    select jsonb_build_object('name',p.proname,'arguments',pg_get_function_identity_arguments(p.oid),
      'result',pg_get_function_result(p.oid),'body',p.prosrc,'owner',pg_get_userbyid(p.proowner),'security_definer',p.prosecdef,
      'volatility',p.provolatile,'settings',p.proconfig,'language',l.lanname,
      'anon',has_function_privilege('anon',p.oid,'execute'),
      'authenticated',has_function_privilege('authenticated',p.oid,'execute'),
      'service_role',has_function_privilege('service_role',p.oid,'execute')) x
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
    where n.nspname='public' and p.proname in (${quoted(functions)})
  ) f),
  'triggers', (select jsonb_agg(x order by x->>'name') from (
    select jsonb_build_object('name',t.tgname,'definition',pg_get_triggerdef(t.oid),'enabled',t.tgenabled) x
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and not t.tgisinternal and (c.relname in (${quoted(tables)}) or t.tgname in
      ('delete_tournament_notification_credentials','revoke_tournament_push_subscription','queue_tournament_push_assignments'))
  ) g)
) as snapshot`;

const db = new PGlite();
try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    alter default privileges in schema public grant execute on functions to service_role;
    create schema auth; create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
    create function public.director_server_entitled(uuid,text) returns boolean language sql as $$ select true $$;
    create table public.tournaments(id uuid primary key,owner_id uuid,status text,is_template boolean,
      sync_deleted_at timestamptz,sync_snapshot jsonb);`);
  for (const migration of ['20261227020000_tournament_notification_identity.sql', '20261227030000_tournament_web_push.sql']) {
    await db.exec(await readFile(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'));
  }
  const expected = (await db.query(query)).rows[0].snapshot;
  const args = [resolve('node_modules/supabase/dist/supabase.js'), 'db', 'query', '--linked',
    '--project-ref', 'krzzosdfqsnanaffrbps', query, '-o', 'json'];
  const remote = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (remote.status !== 0) throw new Error(`Production schema query failed; no migration history was changed. ${remote.stderr}`);
  const actual = JSON.parse(remote.stdout).rows[0].snapshot;
  const canonical = (value) => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
    }
    return value;
  };
  let different = false;
  for (const section of ['tables', 'functions', 'triggers']) {
    const normalize = (entries) => new Map((entries ?? []).map((entry) => [entry.name, entry]));
    const left = normalize(expected[section]), right = normalize(actual[section]);
    for (const name of new Set([...left.keys(), ...right.keys()])) {
      const a = left.get(name), b = right.get(name);
      if (!a || !b) {
        console.log(`${section}: ${name} missing from ${a ? 'production' : 'local fixture'}`);
        different = true;
        continue;
      }
      for (const field of Object.keys(a)) {
        if (JSON.stringify(canonical(a[field])) !== JSON.stringify(canonical(b[field]))) {
          console.log(`${section}: ${name} differs in ${field}`);
          if (field !== 'body') console.log(`  local: ${JSON.stringify(a[field])}\n  production: ${JSON.stringify(b[field])}`);
          different = true;
        }
      }
    }
  }
  if (different) process.exitCode = 1;
  else console.log('Notification table, function, trigger, policy and grant definitions match.');
} finally {
  await db.close();
}
