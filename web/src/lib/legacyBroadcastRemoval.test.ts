import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('does not retain the old standalone broadcast panel or its management route', () => {
  const src = fileURLToPath(new URL('..', import.meta.url));
  const retired = ['Standalone' + 'BroadcastControls', 'Standalone' + 'MatchManage'];
  const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]);
  expect(existsSync(join(src, 'components', `${retired[0]}.tsx`))).toBe(false);
  expect(existsSync(join(src, 'pages', `${retired[1]}.tsx`))).toBe(false);
  for (const file of files(src).filter((path) => /\.(ts|tsx|css)$/.test(path) && !path.includes('.test.'))) {
    const text = readFileSync(file, 'utf8');
    for (const name of retired) expect(text, file).not.toContain(name);
  }
});
