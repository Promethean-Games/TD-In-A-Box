import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('push worker displays valid notifications and rejects malformed payloads', async () => {
  const handlers = {};
  const notifications = [];
  const self = {
    addEventListener: (name, callback) => { handlers[name] = callback; },
    registration: { showNotification: async (...args) => { notifications.push(args); } }
  };
  vm.runInNewContext(await readFile(new URL('../public/tournament-push-worker.js', import.meta.url), 'utf8'), { self, URL });
  let pending;
  handlers.push({ data: { json: () => ({ title: "You're up", body: 'Table 4', tag: 'job-1' }) },
    waitUntil: (promise) => { pending = promise; } });
  await pending;
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0][0], "You're up");
  assert.equal(notifications[0][1].body, 'Table 4');
  handlers.push({ data: { json: () => { throw new Error('bad'); } }, waitUntil: (promise) => { pending = promise; } });
  await pending;
  assert.equal(notifications.length, 1);
});
