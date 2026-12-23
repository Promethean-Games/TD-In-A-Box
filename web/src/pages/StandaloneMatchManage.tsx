import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { v4 as uuid } from 'uuid';
import { pendingStandaloneWinner, standaloneMatchTitle, type MatchPlayer } from '@/lib/standaloneMatch';
import {
  endStandaloneBroadcast, getStandaloneMatch, mutateStandaloneMatch,
  type StandaloneMatchCommand, type StoredStandaloneMatch
} from '@/lib/standaloneMatchApi';
import { getOwnedTdtvBroadcastByTournamentId, refreshOwnedTdtvBroadcasts, subscribeToTdtvBroadcastDirectory, type TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';
import { setTdtvBroadcastHeartbeatChannel } from '@/lib/broadcastDirectory';
import { broadcastHostSession } from '@/lib/broadcastHostSession';
import { clearPublishedBroadcastLiveStream } from '@/lib/broadcast';
import MatchDialog from '@/components/MatchDialog';
import './StandaloneMatch.css';

type Pending = { requestId: string; version: number; command: StandaloneMatchCommand };
const breakLabels = { ALTERNATE: 'Alternate Break', WINNER: 'Winner Breaks', LOSER: 'Loser Breaks' };

export default function StandaloneMatchManage() {
  const { id = '' } = useParams<{ id: string }>();
  const location = useLocation();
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
      await endStandaloneBroadcast(broadcast.channelId, broadcast.broadcastId);
      setTdtvBroadcastHeartbeatChannel(broadcast.channelId, false);
      clearPublishedBroadcastLiveStream(broadcast.channelId);
      const relay = broadcastHostSession.relay;
      if (relay?.broadcastId === broadcast.broadcastId) {
        await relay.stop();
        if (broadcastHostSession.relay === relay) broadcastHostSession.relay = null;
      }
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
  const { details, score } = match;
  const completed = match.status === 'COMPLETED';
  const pendingWinner = pendingStandaloneWinner(details, score);
  const broadcastActive = broadcast && !['ENDED', 'CANCELLED'].includes(broadcast.status);
  const disabled = busy || Boolean(pending) || completed;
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
      <section className="match-scoreboard" aria-label="Scoreboard">
        {([0, 1] as const).map((player: MatchPlayer) => (
          <div className={`match-score-player${score.winner === player ? ' match-winner' : ''}`} key={player}>
            {score.winner === player && <strong>Winner</strong>}
            <h2>{details.players[player].name}</h2>
            {details.players[player].comment && <p>{details.players[player].comment}</p>}
            <p>Race to {details.players[player].raceTo}</p>
            <strong className="match-score" aria-label={`${details.players[player].name} score ${score.scores[player]}`}>{score.scores[player]}</strong>
            <p>{score.breaker === player ? '● Current breaker' : 'Not breaking'}</p>
            {!completed && <>
              <button type="button" className="match-add" disabled={disabled || pendingWinner !== null || score.scores[player] >= details.players[player].raceTo} onClick={() => act({ action: 'SCORE', player, delta: 1 })}>+ Add rack</button>
              <button type="button" disabled={disabled || score.scores[player] === 0} onClick={() => act({ action: 'SCORE', player, delta: -1 })}>− Remove rack</button>
              <button type="button" disabled={disabled || score.breaker === player} onClick={() => act({ action: 'BREAKER', player })}>Set breaker</button>
            </>}
          </div>
        ))}
      </section>
      {!completed && <div className="match-actions">
        <button type="button" disabled={disabled || score.history.length === 0} onClick={() => act({ action: 'UNDO' })}>Undo last score</button>
        {pendingWinner !== null && <button type="button" disabled={disabled} onClick={() => setWinnerOpen(true)}>Confirm winner</button>}
        {match.status === 'SCHEDULED' && (!broadcast || broadcast.status === 'SCHEDULED') && <Link to={`/match/${id}/edit`}>Edit scheduled match</Link>}
      </div>}
      <section className="match-section">
        <h2>Broadcast Controls</h2>
        {broadcastActive ? <button type="button" disabled={busy} onClick={() => setEndOpen(true)}>End Broadcast</button> : !completed && <button type="button" disabled={broadcastLoading || Boolean(broadcastError)} onClick={() => setPrepare(true)}>Start Broadcast</button>}
        {prepare && !broadcastActive && <p role="status">Match saved. Standalone camera preview and live broadcast preparation are not yet integrated. No broadcast has been started.</p>}
        {broadcastActive && <p>Match completion does not end this broadcast.</p>}
      </section>
      <Link to="/">Return to Dashboard</Link>
      {winnerOpen && pendingWinner !== null && <MatchDialog title="Confirm Winner" onCancel={() => { if (!busy) setWinnerOpen(false); }}>
        <p>{details.players[pendingWinner].name} wins {score.scores[0]}–{score.scores[1]}.</p>
          <div className="match-actions"><button type="button" disabled={disabled} onClick={() => act({ action: 'CONFIRM_WINNER' })}>Confirm Winner</button><button type="button" disabled={busy} onClick={() => setWinnerOpen(false)}>Return to Scoring</button></div>
      </MatchDialog>}
      {endOpen && <MatchDialog title="End Broadcast?" onCancel={() => { if (!busy) setEndOpen(false); }}><p>Viewers will no longer receive this broadcast.</p>{broadcastError && <p role="alert">{broadcastError}</p>}<div className="match-actions"><button type="button" disabled={busy} onClick={() => void endBroadcast()}>End Broadcast</button><button type="button" disabled={busy} onClick={() => setEndOpen(false)}>Cancel</button></div></MatchDialog>}
    </main>
  );
}
