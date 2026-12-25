import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = resolve(root, 'staging', 'generated');
const migrations = resolve(target, 'supabase', 'migrations');
mkdirSync(target);
mkdirSync(resolve(target, 'supabase'));
mkdirSync(migrations);
const config = readFileSync(resolve(root, 'supabase', 'config.toml'), 'utf8');
writeFileSync(resolve(target, 'supabase', 'config.toml'),
  /^project_id\s*=/m.test(config) ? config : `project_id = "tdiab-staging"\n\n${config}`, { flag: 'wx' });
writeFileSync(resolve(migrations, '20261215000000_core_schema.sql'),
  readFileSync(resolve(root, 'supabase', 'schema.sql')), { flag: 'wx' });
const legacy = '20261217030000_provision_platform_admin.sql';
for (const name of readdirSync(resolve(root, 'supabase', 'migrations')).filter((item) => item.endsWith('.sql')).sort()) {
  const content = name === legacy
    ? "-- Staging compatibility baseline: no production account is provisioned.\n" +
      "delete from public.platform_admin_config where lower(admin_email) = 'info@promethean-games.com';\n"
    : readFileSync(resolve(root, 'supabase', 'migrations', name));
  writeFileSync(resolve(migrations, name), content, { flag: 'wx' });
}
console.log(`Prepared fresh-staging migration history at ${target}. Never use it on an existing or production database.`);
