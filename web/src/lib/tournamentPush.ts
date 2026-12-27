import { supabase } from './supabase';

function client() {
  if (!supabase) throw new Error('Notifications are unavailable.');
  return supabase;
}

function publicKey(): ArrayBuffer {
  const key = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY;
  if (!key || !/^[A-Za-z0-9_-]{87}$/.test(key)) throw new Error('Tournament notifications are not configured.');
  const decoded = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '=');
  const buffer = new ArrayBuffer(decoded.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
  return buffer;
}

function assertSupported(): void {
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    throw new Error('Background notifications are not supported on this device or browser.');
  }
}

async function worker(): Promise<ServiceWorkerRegistration> {
  const workerPath = import.meta.env.VITE_PORTAL_TARGET === 'directors' ? '/director-service-worker.js' : '/tournament-push-worker.js';
  await navigator.serviceWorker.register(workerPath);
  return navigator.serviceWorker.ready;
}

export async function enableTournamentPush(token: string): Promise<void> {
  assertSupported();
  const applicationServerKey = publicKey();
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');
  const registration = await worker();
  const existing = await registration.pushManager.getSubscription();
  if (existing?.options.applicationServerKey) {
    const previous = new Uint8Array(existing.options.applicationServerKey);
    const expected = new Uint8Array(applicationServerKey);
    if (previous.length !== expected.length || previous.some((byte, index) => byte !== expected[index])) {
      throw new Error('This browser uses a different notification key. Contact the tournament director.');
    }
  }
  const subscription = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const json = subscription.toJSON();
  const { error } = await client().rpc('save_tournament_push_subscription', {
    p_credential: token, p_endpoint: json.endpoint, p_p256dh: json.keys?.p256dh, p_auth: json.keys?.auth
  });
  if (error) {
    if (!existing) await subscription.unsubscribe();
    throw new Error(error.message);
  }
}

export async function disableTournamentPush(token: string): Promise<void> {
  const { error } = await client().rpc('remove_tournament_push_subscription', { p_credential: token });
  if (error) throw new Error(error.message);
}

export async function sendTournamentPushTest(token: string): Promise<void> {
  const { data, error } = await client().functions.invoke('tournament-push', { body: { action: 'test', credential: token } });
  if (error) throw new Error('Unable to request a test notification.');
  if (!data?.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Unable to request a test notification.');
}
