import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

const targets = {
  directors: {
    output: 'dist-directors'
  },
  admin: {
    output: 'dist-admin'
  }
};

const target = targets[process.argv[2]];
if (!target) {
  throw new Error('Specify a portal target: directors or admin.');
}

const scriptDirectory = resolve(fileURLToPath(new URL('.', import.meta.url)));
const webDirectory = resolve(scriptDirectory, '..');
const buildEnv = loadEnv('production', webDirectory, '');
const privateEnvName = /^VITE_.*(?:SECRET|PASSWORD|TOKEN|CREDENTIAL|PRIVATE|SERVICE_ROLE|API_KEY|TURN_USERNAME)/i;
const unsafeEnvNames = Object.keys(buildEnv).filter((name) => privateEnvName.test(name));

if (unsafeEnvNames.length > 0) {
  throw new Error(
    `Refusing to build a browser portal with private VITE_ variables: ${unsafeEnvNames.join(', ')}. ` +
    'Keep privileged credentials in server-side secrets.'
  );
}

const viteCli = resolve(webDirectory, 'node_modules', 'vite', 'bin', 'vite.js');
const build = spawnSync(
  process.execPath,
  [viteCli, 'build', '--base=/', `--outDir=${target.output}`],
  {
    cwd: webDirectory,
    env: {
      ...process.env,
      VITE_PORTAL_TARGET: process.argv[2],
      ...(process.argv[2] === 'admin'
        ? { VITE_PLATFORM_ADMIN_EMAIL: 'info@promethean-games.com' }
        : {})
    },
    stdio: 'inherit'
  }
);

if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

writeFileSync(resolve(webDirectory, target.output, '_redirects'), '/* /index.html 200\n');
