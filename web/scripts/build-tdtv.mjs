import { spawnSync } from 'node:child_process';
import { copyFileSync, writeFileSync } from 'node:fs';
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
// Static hosting serves 404.html for deep links such as /join/CODE, so it must load the app.
copyFileSync(resolve(webDirectory, 'dist-tdtv', 'index.html'), resolve(webDirectory, 'dist-tdtv', '404.html'));
