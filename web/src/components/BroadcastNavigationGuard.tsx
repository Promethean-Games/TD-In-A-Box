import { useCallback, useEffect, useState } from 'react';
import { useBlocker, type BlockerFunction } from 'react-router-dom';
import MatchDialog from '@/components/MatchDialog';

export default function BroadcastNavigationGuard({ active, endBroadcast }: {
  active: boolean;
  endBroadcast: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const blocker = useBlocker(useCallback<BlockerFunction>(({ currentLocation, nextLocation }) =>
    active && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search), [active]));

  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);

  if (blocker.state !== 'blocked') return null;
  const stay = () => {
    if (busy) return;
    setError('');
    blocker.reset();
  };
  const leave = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await endBroadcast();
      blocker.proceed();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to end the broadcast. Please retry.');
      setBusy(false);
    }
  };
  return <MatchDialog title="Broadcast in Progress" onCancel={stay}>
    <p>Leaving this page will end your live broadcast. Are you sure you want to continue?</p>
    {error && <p role="alert">{error}</p>}
    <div className="camera-route-row">
      <button type="button" className="primary-action" autoFocus disabled={busy} onClick={stay}>Stay Live</button>
      <button type="button" className="secondary-action danger-action" disabled={busy} onClick={() => void leave()}>
        {busy ? 'Ending broadcast…' : error ? 'Retry End Broadcast & Leave' : 'End Broadcast & Leave'}
      </button>
    </div>
  </MatchDialog>;
}
