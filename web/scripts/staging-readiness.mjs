import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateStaging } from './staging-config.mjs';

try {
  const config = validateStaging(process.env);
  const migrations = readdirSync(fileURLToPath(new URL('../../supabase/migrations/', import.meta.url)))
    .filter((name) => name.endsWith('.sql')).sort();
  const functions = readdirSync(fileURLToPath(new URL('../../supabase/functions/', import.meta.url)), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== '_shared').map((entry) => entry.name).sort();
  console.log(`Configuration valid for ${new URL(config.url).hostname}.`);
  console.log(`Migrations (${migrations.length}):\n${migrations.join('\n')}`);
  console.log(`Edge Functions (${functions.length}): ${functions.join(', ')}`);
  console.log('Not verified: project identity, key association, schema, Auth, Realtime, Storage, TURN, or network access.');
  console.log('Administrator access requires the staging migration baseline and privileged provisioning; neither has been verified here.');
  console.log('BLOCKED: secure signaling and host leases are not implemented.');
  process.exitCode = 2;
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Invalid staging configuration.');
  process.exitCode = 1;
}
