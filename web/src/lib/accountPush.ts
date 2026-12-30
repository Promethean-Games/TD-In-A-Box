import { supabase } from './supabase';
import { registrationRpc } from './registration';
import { applicationServerKey, pushSupported, pushWorker } from './tournamentPush';

export type NotificationState =
  'enabled' | 'disabled' | 'denied' | 'incomplete' | 'unsupported' | 'expired';

export const NOTIFICATION_STATE_LABELS: Record<NotificationState, string> = {
  enabled: 'Enabled',
  disabled: 'Disabled by player',
  denied: 'Permission denied',
  incomplete: 'Setup incomplete',
  unsupported: 'Unsupported device',
  expired: 'Subscription expired'
};

export interface NotificationStatus {
  choice: 'ENABLED' | 'DECLINED' | null;
  state: NotificationState;
  needsInstall: boolean;
}

interface Settings {
  choice: 'ENABLED' | 'DECLINED' | null;
  devices: number;
  device: 'active' | 'expired' | null;
}

const deviceOffKey = (userId: string) => `tdtv-push-off:${userId}`;

export function needsHomeScreenInstall(): boolean {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

export function deriveNotificationState(input: {
  choice: Settings['choice']; device: Settings['device']; supported: boolean;
  permission: NotificationPermission; subscribed: boolean;
}): NotificationState {
  if (input.choice === 'DECLINED') return 'disabled';
  if (!input.supported) return 'unsupported';
  if (input.permission === 'denied') return 'denied';
  if (input.device === 'expired') return 'expired';
  if (input.permission === 'granted' && input.subscribed && input.device === 'active') return 'enabled';
  return 'incomplete';
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return await registration?.pushManager.getSubscription() ?? null;
}

async function save(subscription: PushSubscription): Promise<void> {
  const json = subscription.toJSON();
  await registrationRpc('release_push_endpoint', { p_endpoint: json.endpoint });
  await registrationRpc('save_account_push_subscription', {
    p_endpoint: json.endpoint, p_p256dh: json.keys?.p256dh, p_auth: json.keys?.auth
  });
}

async function subscribe(replace: boolean): Promise<void> {
  const key = applicationServerKey();
  const registration = await pushWorker();
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && replace) {
    await subscription.unsubscribe();
    subscription = null;
  }
  await save(subscription ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
}

/**
 * Reads this device's state. A returning player who already opted in and granted
 * permission is resubscribed without being prompted again.
 */
export async function getNotificationStatus(userId: string): Promise<NotificationStatus> {
  const supported = pushSupported();
  let subscription = await currentSubscription();
  const endpoint = subscription?.endpoint ?? null;
  if (endpoint) await registrationRpc('release_push_endpoint', { p_endpoint: endpoint });
  let settings = await registrationRpc<Settings>('get_my_notification_settings', { p_endpoint: endpoint });
  const permission = supported ? Notification.permission : 'default';
  if (supported && settings.choice === 'ENABLED' && permission === 'granted' &&
      settings.device !== 'active' && window.localStorage.getItem(deviceOffKey(userId)) !== '1') {
    try {
      await subscribe(settings.device === 'expired');
      subscription = await currentSubscription();
      settings = await registrationRpc<Settings>('get_my_notification_settings', { p_endpoint: subscription?.endpoint ?? null });
    } catch (error) {
      console.warn('Unable to restore tournament notifications.', error);
    }
  }
  return {
    choice: settings.choice,
    state: deriveNotificationState({ ...settings, supported, permission, subscribed: Boolean(subscription) }),
    needsInstall: needsHomeScreenInstall()
  };
}

export async function enableAccountPush(userId: string): Promise<void> {
  await registrationRpc('set_notification_choice', { p_choice: 'ENABLED' });
  if (!pushSupported()) throw new Error('Push notifications are not supported on this device or browser.');
  // Permission must be requested directly from the player's tap.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');
  window.localStorage.removeItem(deviceOffKey(userId));
  const current = await currentSubscription();
  const settings = await registrationRpc<Settings>('get_my_notification_settings', { p_endpoint: current?.endpoint ?? null });
  await subscribe(settings.device === 'expired');
}

export async function declineNotifications(): Promise<void> {
  await registrationRpc('set_notification_choice', { p_choice: 'DECLINED' });
}

export async function disableThisDevice(userId: string): Promise<void> {
  const subscription = await currentSubscription();
  if (subscription) await registrationRpc('remove_account_push_subscription', { p_endpoint: subscription.endpoint });
  window.localStorage.setItem(deviceOffKey(userId), '1');
}

/** Stops this browser receiving the signed-in account's alerts. Call before signing out. */
export async function detachAccountPush(): Promise<void> {
  let subscription: PushSubscription | null = null;
  try {
    subscription = await currentSubscription();
    if (!subscription || !supabase) return;
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const { error } = await supabase.rpc('remove_account_push_subscription', { p_endpoint: subscription.endpoint });
    // PGRST202: the account notification migration is not installed, so nothing is linked.
    if (error && error.code !== 'PGRST202') await subscription.unsubscribe();
  } catch {
    await subscription?.unsubscribe().catch(() => false);
  }
}
