import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = resolve(fileURLToPath(new URL('.', import.meta.url)));
const webDirectory = resolve(scriptDirectory, '..');
const viteCli = resolve(webDirectory, 'node_modules', 'vite', 'bin', 'vite.js');
const build = spawnSync(
  process.execPath,
  [viteCli, 'build', '--base=/', '--outDir=dist-tdtv'],
  {
    cwd: webDirectory,
    env: { ...process.env, VITE_TDTV_PUBLIC_BUILD: 'true' },
    stdio: 'inherit'
  }
);

if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

writeFileSync(resolve(webDirectory, 'dist-tdtv', 'CNAME'), 'watchtdtv.com\n');
