import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { v4 as uuid } from 'uuid';
import { pendingStandaloneWinner, standaloneMatchTitle } from '@/lib/standaloneMatch';
import {
  getStandaloneMatch, mutateStandaloneMatch,
  type StandaloneMatchCommand, type StoredStandaloneMatch
} from '@/lib/standaloneMatchApi';
import { getOwnedTdtvBroadcastByTournamentId, refreshOwnedTdtvBroadcasts, subscribeToTdtvBroadcastDirectory, type TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';
import MatchDialog from '@/components/MatchDialog';
import StandaloneBroadcastControls from '@/components/StandaloneBroadcastControls';
import StandaloneMatchScoreboard from '@/components/StandaloneMatchScoreboard';
import { useBroadcastController } from '@/lib/useBroadcastController';
import './StandaloneMatch.css';

type Pending = { requestId: string; version: number; command: StandaloneMatchCommand };
const breakLabels = { ALTERNATE: 'Alternate Break', WINNER: 'Winner Breaks', LOSER: 'Loser Breaks' };

export default function StandaloneMatchManage() {
  const { id = '' } = useParams<{ id: string }>();
  const location = useLocation();
  const controller = useBroadcastController();
  const [match, setMatch] = useState<StoredStandaloneMatch | null>(null);
  const [broadcast, setBroadcast] = useState<TdtvBroadcastDirectoryEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [broadcastError, setBroadcastError] = useState('');
  const [broadcastLoading, setBroadcastLoading] = useState(true);
  const [pending, setPending] = useState<Pending | null>(null);
  const [winnerOpen, setWinnerOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [prepare, setPrepare] = useState(new URLSearchParams(location.search).has('prepare'));
  const lock = useRef(false);
  const pendingRef = useRef<Pending | null>(null);
  const latestVersion = useRef(0);

  const acceptMatch = useCallback((value: StoredStandaloneMatch) => {
    if (value.version < latestVersion.current) return;
    latestVersion.current = value.version;
    setMatch(value);
  }, []);

  const refresh = useCallback(async () => {
    const value = await getStandaloneMatch(id);
    acceptMatch(value);
    return value;
  }, [acceptMatch, id]);

  useEffect(() => {
    let active = true;
    latestVersion.current = 0;
    setLoading(true);
    void refresh().then((value) => {
      if (active && pendingStandaloneWinner(value.details, value.score) !== null) setWinnerOpen(true);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Unable to load the match.');
    }).finally(() => { if (active) setLoading(false); });
    const onOnline = () => {
      if (pendingRef.current || lock.current) return;
      void refresh().catch((reason: unknown) => setError(`Unable to refresh match: ${reason instanceof Error ? reason.message : 'Network error'}`));
    };
    window.addEventListener('online', onOnline);
    return () => { active = false; window.removeEventListener('online', onOnline); };
  }, [refresh]);

  useEffect(() => {
    let active = true;
    const update = () => { if (active) setBroadcast(getOwnedTdtvBroadcastByTournamentId(id)); };
    const unsubscribe = subscribeToTdtvBroadcastDirectory(update);
    setBroadcastLoading(true);
    void refreshOwnedTdtvBroadcasts().then(update).catch((reason: unknown) => {
      if (active) setBroadcastError(reason instanceof Error ? reason.message : 'Unable to load broadcast status.');
    }).finally(() => { if (active) setBroadcastLoading(false); });
    return () => { active = false; unsubscribe(); };
  }, [id]);

  async function send(request: Pending) {
    if (lock.current) return;
    lock.current = true;
    pendingRef.current = request;
    setPending(request);
    setBusy(true);
    setError('');
    try {
      const updated = await mutateStandaloneMatch(id, request.requestId, request.version, request.command);
      acceptMatch(updated);
      pendingRef.current = null;
      setPending(null);
      if (pendingStandaloneWinner(updated.details, updated.score) !== null) setWinnerOpen(true);
      if (request.command.action === 'CONFIRM_WINNER') setWinnerOpen(false);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Unable to update the match.';
      if (message.includes('Match changed elsewhere')) {
        pendingRef.current = null;
        setPending(null);
        try {
          await refresh();
          setError('The match changed elsewhere. The latest score has been loaded; review it before trying again.');
        } catch (refreshError) {
          setError(`The match changed elsewhere, but refresh failed: ${refreshError instanceof Error ? refreshError.message : 'Network error'}. Reload before scoring.`);
          pendingRef.current = request;
          setPending(request);
        }
      } else {
        setError(`${message} Retry the same action to safely resolve its outcome.`);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function act(command: StandaloneMatchCommand) {
    if (!match || busy || pending || lock.current) return;
    void send({ requestId: uuid(), version: match.version, command });
  }

  async function endBroadcast() {
    if (!broadcast || lock.current) return;
    lock.current = true;
    setBusy(true);
    setBroadcastError('');
    try {
      await controller.terminate(broadcast, { cancelScheduled: false, releaseMedia: true });
      await refreshOwnedTdtvBroadcasts();
      setBroadcast(getOwnedTdtvBroadcastByTournamentId(id));
      setEndOpen(false);
    } catch (reason) {
      setBroadcastError(reason instanceof Error ? reason.message : 'Unable to end broadcast.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (loading) return <main className="match-page"><p role="status">Loading match...</p></main>;
  if (!match) return <main className="match-page"><p role="alert">{error}</p><Link to="/">Return to Dashboard</Link></main>;
  const { details } = match;
  const completed = match.status === 'COMPLETED';
  return (
    <main className="match-page">
      <header>
        <p className="match-kicker">MATCH · {completed ? 'FINAL' : match.status.replace('_', ' ')}</p>
        <h1>{standaloneMatchTitle(details)}</h1>
        <p>{details.gameType} · {breakLabels[details.breakFormat]} · Broadcast: {broadcastLoading ? 'Loading' : broadcastError ? 'Unknown' : broadcast?.status ?? 'Not started'}</p>
      </header>
      {error && <p className="match-error" role="alert">{error}</p>}
      {broadcastError && <p className="match-error" role="alert">Broadcast status: {broadcastError}</p>}
      {pending && !busy && <button type="button" onClick={() => void send(pending)}>Retry Last Action</button>}
      {busy && <p role="status">Saving...</p>}
      <StandaloneMatchScoreboard match={match} busy={busy} pending={Boolean(pending)}
        canEdit={match.status === 'SCHEDULED' && (!broadcast || broadcast.status === 'SCHEDULED')}
        winnerOpen={winnerOpen} onAction={act} onWinnerOpenChange={setWinnerOpen} />
      {!broadcastLoading && <StandaloneBroadcastControls match={match} publication={broadcast} preparing={prepare}
        onPrepare={() => setPrepare(true)} onEnd={() => setEndOpen(true)} />}
      <Link to="/">Return to Dashboard</Link>
      {endOpen && <MatchDialog title="End Broadcast?" onCancel={() => { if (!busy) setEndOpen(false); }}><p>Viewers will no longer receive this broadcast.</p>{broadcastError && <p role="alert">{broadcastError}</p>}<div className="match-actions"><button type="button" disabled={busy} onClick={() => void endBroadcast()}>End Broadcast</button><button type="button" disabled={busy} onClick={() => setEndOpen(false)}>Cancel</button></div></MatchDialog>}
    </main>
  );
}
