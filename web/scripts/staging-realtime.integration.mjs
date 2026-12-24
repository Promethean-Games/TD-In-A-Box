import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { validateStaging } from './staging-config.mjs';

if (process.env.RUN_STAGING_REALTIME_TEST !== 'yes') {
  console.error('Set RUN_STAGING_REALTIME_TEST=yes only for the isolated staging project.');
  process.exit(1);
}
const config = validateStaging(process.env);
const email = process.env.STAGING_VIEWER_EMAIL;
const password = process.env.STAGING_VIEWER_PASSWORD;
if (!email || !password) throw new Error('Provide a synthetic staging viewer email and password.');
const anonymous = createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false } });
const authenticated = createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false } });
const { error } = await authenticated.auth.signInWithPassword({ email, password });
if (error) throw new Error(`Staging viewer sign-in failed: ${error.message}`);
const topic = `tdiab-staging-probe-${randomUUID()}`;
const received = [];
const clientA = anonymous.channel(topic, { config: { broadcast: { ack: true } } });
const clientB = authenticated.channel(topic, { config: { broadcast: { ack: true } } });
clientA.on('broadcast', { event: 'probe' }, ({ payload }) => received.push(payload));
clientB.on('broadcast', { event: 'probe' }, ({ payload }) => received.push(payload));
const subscribe = (channel) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Realtime subscription timed out.')), 10000);
  channel.subscribe((status, cause) => {
    if (status === 'SUBSCRIBED') { clearTimeout(timer); resolve(); }
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || cause) {
      clearTimeout(timer);
      reject(cause ?? new Error(`Realtime subscription failed: ${status}`));
    }
  });
});
try {
  await Promise.all([subscribe(clientA), subscribe(clientB)]);
  const a = await clientA.send({ type: 'broadcast', event: 'probe', payload: { sender: 'anonymous' } });
  const b = await clientB.send({ type: 'broadcast', event: 'probe', payload: { sender: 'authenticated' } });
  if (a !== 'ok' || b !== 'ok') throw new Error('Realtime rejected a probe message.');
  const deadline = Date.now() + 10000;
  while (received.length < 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  if (!received.some((item) => item.sender === 'anonymous') ||
      !received.some((item) => item.sender === 'authenticated')) throw new Error('Realtime messages were not delivered.');
  console.log('Anonymous and authenticated public Realtime connectivity passed; host authorization was not tested.');
} finally {
  await Promise.all([anonymous.removeChannel(clientA), authenticated.removeChannel(clientB)]);
  await authenticated.auth.signOut();
}
