import { supabase } from './supabase';

function client() {
  if (!supabase) throw new Error('Notifications are unavailable.');
  return supabase;
}

export function applicationServerKey(): ArrayBuffer {
  const key = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY;
  if (!key || !/^[A-Za-z0-9_-]{87}$/.test(key)) throw new Error('Tournament notifications are not configured.');
  const decoded = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '=');
  const buffer = new ArrayBuffer(decoded.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
  return buffer;
}

export function pushSupported(): boolean {
  return Boolean(window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);
}

function assertSupported(): void {
  if (!pushSupported()) throw new Error('Background notifications are not supported on this device or browser.');
}

export async function pushWorker(): Promise<ServiceWorkerRegistration> {
  const workerPath = import.meta.env.VITE_PORTAL_TARGET === 'directors' ? '/director-service-worker.js' : '/tournament-push-worker.js';
  await navigator.serviceWorker.register(workerPath);
  return navigator.serviceWorker.ready;
}

async function updateWorkerLink(registration: ServiceWorkerRegistration, action: string, credential: string, credentialId: string): Promise<void> {
  if (!registration.active) throw new Error('The notification service worker is unavailable.');
  await new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => { channel.port1.close(); reject(new Error('Unable to save the private participant link.')); }, 5000);
    channel.port1.onmessage = (event: MessageEvent<{ ok?: boolean }>) => {
      window.clearTimeout(timer);
      channel.port1.close();
      if (event.data?.ok) resolve();
      else reject(new Error('Unable to save the private participant link.'));
    };
    registration.active!.postMessage({ action, credential, credentialId }, [channel.port2]);
  });
}

async function credentialHash(credential: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(credential));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function enableTournamentPush(token: string): Promise<void> {
  assertSupported();
  const serverKey = applicationServerKey();
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');
  const registration = await pushWorker();
  const existing = await registration.pushManager.getSubscription();
  if (existing?.options.applicationServerKey) {
    const previous = new Uint8Array(existing.options.applicationServerKey);
    const expected = new Uint8Array(serverKey);
    if (previous.length !== expected.length || previous.some((byte, index) => byte !== expected[index])) {
      throw new Error('This browser uses a different notification key. Contact the tournament director.');
    }
  }
  const subscription = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
  const json = subscription.toJSON();
  const { data, error } = await client().rpc('save_tournament_push_subscription', {
    p_credential: token, p_endpoint: json.endpoint, p_p256dh: json.keys?.p256dh, p_auth: json.keys?.auth
  });
  if (error) {
    if (!existing) await subscription.unsubscribe();
    throw new Error(error.message);
  }
  try {
    if (typeof data !== 'string' || data !== await credentialHash(token)) throw new Error('Invalid participant registration response.');
    await updateWorkerLink(registration, 'save-participant-link', token, data);
  } catch (failure) {
    const { error: rollbackError } = await client().rpc('remove_tournament_push_subscription', { p_credential: token });
    if (rollbackError) throw new Error('Unable to save the private link or disable the subscription. Please try disabling notifications.');
    throw failure;
  }
}

export async function disableTournamentPush(token: string): Promise<void> {
  const { error } = await client().rpc('remove_tournament_push_subscription', { p_credential: token });
  if (error) throw new Error(error.message);
  const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  if (registration?.active) await updateWorkerLink(registration, 'remove-participant-link', token, await credentialHash(token));
}

export async function sendTournamentPushTest(token: string): Promise<void> {
  const { data, error } = await client().functions.invoke('tournament-push', { body: { action: 'test', credential: token } });
  if (error) throw new Error('Unable to request a test notification.');
  if (!data?.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Unable to request a test notification.');
}
