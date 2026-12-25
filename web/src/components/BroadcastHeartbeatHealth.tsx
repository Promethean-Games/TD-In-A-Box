import { useEffect, useState } from 'react';
import {
  getBroadcastHeartbeatHealth, reconcileBroadcastHeartbeat, setTdtvBroadcastHeartbeatChannel,
  subscribeToTdtvBroadcastDirectory, type TdtvBroadcastDirectoryEntry
} from '@/lib/broadcastDirectory';

export default function BroadcastHeartbeatHealth({ publication, onReconnect }: {
  publication: TdtvBroadcastDirectoryEntry; onReconnect: () => void;
}) {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const unsubscribe = subscribeToTdtvBroadcastDirectory(() => setVersion((value) => value + 1));
    const timer = window.setInterval(() => setVersion((value) => value + 1), 1000);
    return () => { unsubscribe(); window.clearInterval(timer); };
  }, []);

  const health = getBroadcastHeartbeatHealth(publication.channelId, publication.broadcastId);
  const elapsed = health ? Math.max(0, Math.floor((Date.now() - (health.lastAcknowledgedAt ?? health.startedAt)) / 1000)) : null;
  const interrupted = !health || health.terminal || (elapsed !== null && elapsed >= 90);
  const stable = health && health.lastAcknowledgedAt !== null && health.failures === 0 && elapsed !== null && elapsed < 60;
  const label = interrupted ? 'BROADCAST INTERRUPTED' : stable ? 'LIVE' : 'CONNECTION UNSTABLE';
  return <div role="status">
    <strong style={{ color: interrupted ? '#dc2626' : stable ? '#16a34a' : '#b45309' }}>{label}</strong>
    <details>
      <summary>Connection diagnostics</summary>
      <p>Last successful heartbeat: {health?.lastAcknowledgedAt ? new Date(health.lastAcknowledgedAt).toLocaleTimeString() : 'Not acknowledged'}</p>
      <p>Seconds since acknowledgment: {health?.lastAcknowledgedAt && elapsed !== null ? elapsed : 'Unknown'}</p>
      <p>Consecutive failures: {health?.failures ?? 0}</p>
      <p>Last error: {health?.lastError ?? 'None'}</p>
      <p>Next retry: {health?.nextRetryAt ? new Date(health.nextRetryAt).toLocaleTimeString() : 'Not scheduled'}</p>
    </details>
    <button type="button" className="secondary-action" disabled={health?.terminal}
      onClick={() => {
        if (!health) setTdtvBroadcastHeartbeatChannel(publication.channelId, true, publication.broadcastId, publication.relaySessionId);
        else reconcileBroadcastHeartbeat(publication.channelId, publication.broadcastId);
        onReconnect();
      }}>Reconnect Broadcast</button>
  </div>;
}
