import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateStaging } from './staging-config.mjs';

const target = process.argv[2];
if (!['directors', 'tdtv', 'admin'].includes(target)) throw new Error('Specify directors, tdtv, or admin.');
const config = validateStaging(process.env);
const web = resolve(fileURLToPath(new URL('..', import.meta.url)));
const output = resolve(web, 'dist-staging', target);
const env = { ...process.env, VITE_APP_ENV: 'staging', VITE_SUPABASE_URL: config.url,
  VITE_SUPABASE_ANON_KEY: config.key, VITE_TDTV_PUBLIC_ORIGIN: config.viewer,
  VITE_PORTAL_TARGET: target, VITE_TDTV_PUBLIC_BUILD: String(target === 'tdtv') };
const result = spawnSync(process.execPath, [resolve(web, 'node_modules', 'vite', 'bin', 'vite.js'),
  'build', '--base=/', `--outDir=${output}`], { cwd: web, env, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
mkdirSync(output, { recursive: true });
writeFileSync(resolve(output, '_redirects'), '/* /index.html 200\n');
