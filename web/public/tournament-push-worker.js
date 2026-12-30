function participantLinkStore(action, key, credential) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('tdiab-participant-push', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('links');
    request.onerror = () => reject(new Error('Unable to access participant links.'));
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction('links', action === 'get' ? 'readonly' : 'readwrite');
      const store = transaction.objectStore('links');
      const operation = action === 'get' ? store.get(key) :
        action === 'save' ? store.put(credential, key) : store.delete(key);
      let value;
      operation.onsuccess = () => { value = operation.result; };
      transaction.oncomplete = () => { database.close(); resolve(value); };
      transaction.onerror = () => { database.close(); reject(new Error('Unable to update participant links.')); };
      transaction.onabort = () => { database.close(); reject(new Error('Participant link update was cancelled.')); };
    };
  });
}

self.addEventListener('message', (event) => {
  const { action, credential, credentialId } = event.data || {};
  const port = event.ports && event.ports[0];
  if (!port || !['save-participant-link', 'remove-participant-link'].includes(action) ||
      typeof credential !== 'string' || !/^[0-9a-f]{64}$/.test(credential) ||
      typeof credentialId !== 'string' || !/^[0-9a-f]{64}$/.test(credentialId)) return;
  event.waitUntil((async () => {
    try {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(credential));
      const actual = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
      if (actual !== credentialId) throw new Error('Invalid participant link.');
      await participantLinkStore(action === 'save-participant-link' ? 'save' : 'delete', credentialId, credential);
      port.postMessage({ ok: true });
    } catch {
      port.postMessage({ ok: false });
    }
  })());
});

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let data;
    try { data = event.data && event.data.json(); } catch { data = null; }
    if (!data || typeof data.title !== 'string' || typeof data.body !== 'string') return;
    await self.registration.showNotification(data.title.slice(0, 100), {
      body: data.body.slice(0, 240),
      tag: typeof data.tag === 'string' ? data.tag.slice(0, 100) : undefined,
      data: {
        credentialId: typeof data.credentialId === 'string' && /^[0-9a-f]{64}$/.test(data.credentialId)
          ? data.credentialId : null,
        path: typeof data.path === 'string' && /^\/join\/[0-9A-F]{8}$/.test(data.path) ? data.path : null
      }
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const path = event.notification.data && event.notification.data.path;
    const id = event.notification.data && event.notification.data.credentialId;
    const credential = typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)
      ? await participantLinkStore('get', id) : null;
    const destination = typeof path === 'string' && /^\/join\/[0-9A-F]{8}$/.test(path) ? path
      : typeof credential === 'string' && /^[0-9a-f]{64}$/.test(credential)
        ? `/participant-status#${credential}` : '/participant-status';
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const current = windows.find((client) => {
      const url = new URL(client.url);
      return url.origin === self.location.origin && `${url.pathname}${url.hash}` === destination;
    });
    if (current) return current.focus();
    return self.clients.openWindow(destination);
  })());
});
