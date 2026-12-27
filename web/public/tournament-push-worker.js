self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let data;
    try { data = event.data && event.data.json(); } catch { data = null; }
    if (!data || typeof data.title !== 'string' || typeof data.body !== 'string') return;
    await self.registration.showNotification(data.title.slice(0, 100), {
      body: data.body.slice(0, 240),
      tag: typeof data.tag === 'string' ? data.tag.slice(0, 100) : undefined
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const current = windows.find((client) => new URL(client.url).pathname === '/participant-status');
    if (current) return current.focus();
    return self.clients.openWindow('/');
  })());
});
