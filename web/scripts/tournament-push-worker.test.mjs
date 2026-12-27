import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';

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

test('notification opens only the private link matching its participant', async () => {
  const handlers = {};
  const links = new Map();
  let opened;
  const indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = {
          close() {},
          transaction() {
            const transaction = {
              objectStore() {
                return {
                  put(value, key) { links.set(key, value); return operation(key); },
                  get(key) { return operation(links.get(key)); },
                  delete(key) { links.delete(key); return operation(undefined); }
                };
                function operation(value) {
                  const result = { result: value };
                  queueMicrotask(() => { result.onsuccess?.(); transaction.oncomplete?.(); });
                  return result;
                }
              }
            };
            return transaction;
          }
        };
        request.onsuccess();
      });
      return request;
    }
  };
  const self = {
    addEventListener: (name, callback) => { handlers[name] = callback; },
    location: { origin: 'https://app.example.test' },
    clients: { matchAll: async () => [], openWindow: async (url) => { opened = url; } }
  };
  vm.runInNewContext(await readFile(new URL('../public/tournament-push-worker.js', import.meta.url), 'utf8'),
    { self, indexedDB, crypto: webcrypto, TextEncoder, Uint8Array, URL });
  const credential = 'a'.repeat(64);
  const credentialId = createHash('sha256').update(credential).digest('hex');
  let pending;
  let response;
  handlers.message({ data: { action: 'save-participant-link', credential, credentialId },
    ports: [{ postMessage: (value) => { response = value; } }], waitUntil: (promise) => { pending = promise; } });
  await pending;
  assert.equal(response.ok, true);
  handlers.notificationclick({ notification: { data: { credentialId }, close() {} },
    waitUntil: (promise) => { pending = promise; } });
  await pending;
  assert.equal(opened, `/participant-status#${credential}`);
  handlers.message({ data: { action: 'remove-participant-link', credential, credentialId },
    ports: [{ postMessage() {} }], waitUntil: (promise) => { pending = promise; } });
  await pending;
  handlers.notificationclick({ notification: { data: { credentialId }, close() {} },
    waitUntil: (promise) => { pending = promise; } });
  await pending;
  assert.equal(opened, '/participant-status');
});
