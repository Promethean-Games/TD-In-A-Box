import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export function stagingAdminConfig(env, action) {
  if (!['mark', 'provision'].includes(action)) throw new Error('Specify mark or provision.');
  const staging = env.STAGING_SUPABASE_PROJECT_REF?.trim().toLowerCase();
  const production = env.PRODUCTION_SUPABASE_PROJECT_REF?.trim().toLowerCase();
  if (!/^[a-z0-9]{20}$/.test(staging ?? '') || !/^[a-z0-9]{20}$/.test(production ?? '') ||
      staging === production) throw new Error('Distinct staging and production project references are required.');
  if (!env.PGPASSWORD || !env.PGSSLROOTCERT) throw new Error('PGPASSWORD and PGSSLROOTCERT are required.');
  const userId = env.STAGING_ADMIN_USER_ID?.trim().toLowerCase() ?? '';
  if (action === 'provision' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userId)) {
    throw new Error('STAGING_ADMIN_USER_ID must be an existing Auth user UUID.');
  }
  return { staging, production, userId };
}

function run() {
  const action = process.argv[2];
  const { staging, production, userId } = stagingAdminConfig(process.env, action);
  const sqlFile = fileURLToPath(new URL(action === 'mark' ? './mark-staging.sql' : './provision-admin.sql', import.meta.url));
  const env = { ...process.env, PGSSLMODE: 'verify-full' };
  for (const name of ['PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS', 'PGHOSTADDR']) delete env[name];
  const variables = `select set_config('tdiab.staging_ref', '${staging}', false), ` +
    `set_config('tdiab.production_ref', '${production}', false), ` +
    `set_config('tdiab.admin_user_id', '${userId}', false);`;
  const result = spawnSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', `db.${staging}.supabase.co`,
    '-p', '5432', '-U', 'postgres', '-d', 'postgres', '-c', variables, '-f', sqlFile],
  { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { run(); } catch (error) {
    console.error(error instanceof Error ? error.message : 'Staging administrator provisioning failed.');
    process.exitCode = 1;
  }
}
