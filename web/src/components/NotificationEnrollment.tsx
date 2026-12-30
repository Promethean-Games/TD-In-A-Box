import { useCallback, useEffect, useState } from 'react';
import {
  NOTIFICATION_STATE_LABELS, declineNotifications, disableThisDevice, enableAccountPush,
  getNotificationStatus, type NotificationStatus
} from '@/lib/accountPush';
import { registrationRpc } from '@/lib/registration';
import './Join.css';

const HELP: Partial<Record<NotificationStatus['state'], string>> = {
  denied: 'Notifications are blocked. Open your browser or device settings, allow notifications for watchtdtv.com, then try again.',
  unsupported: 'This browser cannot receive push alerts. Keep this page open to see your updates here.',
  expired: 'Your alert subscription expired. Enable notifications again.',
  incomplete: 'This device is not set up yet.'
};

export default function NotificationEnrollment({ userId, code, settingsOpen = false, onState }: {
  userId: string; code: string; settingsOpen?: boolean; onState?: (label: string) => void;
}) {
  const [status, setStatus] = useState<NotificationStatus | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await getNotificationStatus(userId);
      setStatus(next);
      onState?.(NOTIFICATION_STATE_LABELS[next.state]);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to check notification settings.');
    }
  }, [userId, onState]);

  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (action: () => Promise<void>, success: string) => {
    setBusy(true); setError(''); setMessage('');
    try {
      await action();
      setMessage(success);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update notifications.');
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  if (!status) return error ? <div className="join-card"><p className="join-error" role="alert">{error}</p></div> : null;

  const firstTime = status.choice === null;
  if (!firstTime && !settingsOpen) return null;
  const enable = () => void run(() => enableAccountPush(userId), 'Notifications enabled on this device.');

  return (
    <section className="join-card" aria-label="Notification settings">
      <h2>{firstTime ? 'Never miss your match!' : 'Notification Settings'}</h2>
      {firstTime
        ? <p>Receive notifications when you&apos;re on deck, assigned a table, or needed by the tournament director.</p>
        : <>
          <p className={`join-badge join-badge--${status.state}`}>{NOTIFICATION_STATE_LABELS[status.state]}</p>
          {HELP[status.state] && <p>{HELP[status.state]}</p>}
        </>}
      {status.needsInstall && (
        <div className="join-success">
          <p><strong>iPhone or iPad:</strong> tap Share, choose Add to Home Screen, then open TDTV from your Home Screen and enable notifications there.</p>
        </div>
      )}
      <div className="join-actions">
        {status.state !== 'enabled' && status.state !== 'unsupported' && !status.needsInstall &&
          <button type="button" className="join-button join-button--primary" disabled={busy} onClick={enable}>Enable Notifications</button>}
        {firstTime &&
          <button type="button" className="join-button" disabled={busy}
            onClick={() => void run(declineNotifications, 'You will not be notified. You can change this later in Notification Settings.')}>
            I don&apos;t want to be notified
          </button>}
        {status.state === 'enabled' && <>
          <button type="button" className="join-button" disabled={busy}
            onClick={() => void run(() => registrationRpc('queue_my_push_test', { p_code: code }), 'Test queued. Delivery can take up to a minute.')}>
            Send Test Notification
          </button>
          <button type="button" className="join-button" disabled={busy}
            onClick={() => void run(() => disableThisDevice(userId), 'Notifications turned off on this device.')}>
            Turn off on this device
          </button>
        </>}
        {!firstTime && status.choice !== 'DECLINED' &&
          <button type="button" className="join-button" disabled={busy}
            onClick={() => void run(async () => { await disableThisDevice(userId); await declineNotifications(); }, 'All tournament notifications are off.')}>
            Turn off all notifications
          </button>}
      </div>
      {message && <p className="join-success" role="status">{message}</p>}
      {error && <p className="join-error" role="alert">{error}</p>}
    </section>
  );
}
