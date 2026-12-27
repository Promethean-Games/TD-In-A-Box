import { useCallback, useEffect, useRef, useState } from 'react';
import { acknowledgeParticipantStatus, getParticipantStatus, participantRaceTo, type ParticipantStatus as Status } from '@/lib/participantStatus';
import { disableTournamentPush, enableTournamentPush, sendTournamentPushTest } from '@/lib/tournamentPush';
import '@/components/ParticipantStatusLink.css';

export function participantStatusUpdate(previous: Status, current: Status): string | null {
  if (previous.status !== 'COMPLETED' && current.status === 'COMPLETED') {
    return 'This tournament is complete.';
  }
  if (current.match?.table &&
    (previous.match?.id !== current.match.id || previous.match?.table !== current.match.table)) {
    return `Current assignment: table ${current.match.table}${current.match.opponent ? ` against ${current.match.opponent}` : ''}.`;
  }
  if (previous.match?.table && !current.match?.table) {
    return 'Your previous table assignment is no longer current.';
  }
  return null;
}

export default function ParticipantStatus() {
  const token = window.location.hash.slice(1);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [update, setUpdate] = useState('');
  const [busy, setBusy] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState('');
  const request = useRef(0);
  const previousStatus = useRef<Status | null>(null);

  const refresh = useCallback(async () => {
    const sequence = ++request.current;
    try {
      const next = await getParticipantStatus(token);
      if (sequence !== request.current) return;
      if (previousStatus.current) {
        const notice = participantStatusUpdate(previousStatus.current, next);
        if (notice) setUpdate(notice);
      }
      previousStatus.current = next;
      setStatus(next); setError('');
    }
    catch (failure) {
      if (sequence !== request.current) return;
      setStatus(null);
      setUpdate('');
      setError(failure instanceof Error ? failure.message : 'Unable to load tournament status.');
    }
  }, [token]);
  useEffect(() => {
    const requestCounter = request;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => { requestCounter.current++; window.clearInterval(timer); };
  }, [refresh]);
  useEffect(() => { setMessage(''); }, [status?.match?.id, status?.match?.table]);

  async function acknowledge() {
    const match = status?.match;
    if (!match?.table) return;
    setBusy(true); setMessage('');
    try {
      await acknowledgeParticipantStatus(token, match.id, match.table);
      if (previousStatus.current?.match?.id === match.id && previousStatus.current.match.table === match.table) {
        setMessage('Your director has been notified.');
      }
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : 'Unable to acknowledge your match.');
      await refresh();
    } finally { setBusy(false); }
  }

  async function pushAction(action: 'enable' | 'disable' | 'test') {
    setPushBusy(true); setPushMessage('');
    try {
      if (action === 'enable') {
        await enableTournamentPush(token);
        setPushMessage('Notifications enabled on this device.');
      } else if (action === 'disable') {
        await disableTournamentPush(token);
        setPushMessage('Tournament notifications disabled for this player.');
      } else {
        await sendTournamentPushTest(token);
        setPushMessage('Test queued. It may take a minute to send; delivery is not guaranteed.');
      }
    } catch (failure) {
      setPushMessage(failure instanceof Error ? failure.message : 'Unable to update notifications.');
    } finally { setPushBusy(false); }
  }

  return <div className="participant-status-card">
    <h1>Tournament status</h1>
    {error && <p role="alert">{error}</p>}
    {!status && !error && <p role="status">Loading tournament status…</p>}
    {status && <>
      <h2>{status.tournamentName}</h2>
      <p>{status.playerName}{status.venue ? ` · ${status.venue}` : ''}{status.game ? ` · ${status.game}` : ''}</p>
      {status.match ? <>
        <p>Opponent: {status.match.opponent ?? 'To be determined'}</p>
        <p>Table: {status.match.table ?? 'Not assigned'}</p>
        <p>Match status: {status.match.state === 'IN_PROGRESS' ? 'In progress' : 'Ready'}</p>
        {participantRaceTo(status) !== null && <p>Race to {participantRaceTo(status)}</p>}
        <button type="button" disabled={!status.match.table || busy} onClick={() => void acknowledge()}>
          I&apos;m On My Way
        </button>
      </> : <p>{status.status === 'COMPLETED' ? 'This tournament is complete.' : 'No current match assignment.'}</p>}
      <p>This page also checks for updates while open.</p>
      <button type="button" disabled={pushBusy} onClick={() => void pushAction('enable')}>Enable Notifications</button>
      <button type="button" disabled={pushBusy} onClick={() => void pushAction('test')}>Send Test Notification</button>
      <button type="button" disabled={pushBusy} onClick={() => void pushAction('disable')}>Disable Notifications</button>
      <p>On iPhone, use Share → Add to Home Screen, then open the saved app to enable notifications.</p>
      {pushMessage && <p role="status">{pushMessage}</p>}
    </>}
    {update && <div role="status" aria-live="polite">
      <p>{update}</p>
      <button type="button" onClick={() => setUpdate('')}>Dismiss update</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </div>;
}
