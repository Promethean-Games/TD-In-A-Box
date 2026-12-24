import { useCallback, useEffect, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { pendingStandaloneWinner } from '@/lib/standaloneMatch';
import { getStandaloneMatch, mutateStandaloneMatch, type StandaloneMatchCommand, type StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import StandaloneMatchScoreboard from '@/components/StandaloneMatchScoreboard';
import '@/pages/StandaloneMatch.css';

type Pending = { requestId: string; version: number; command: StandaloneMatchCommand };
const breakLabels = { ALTERNATE: 'Alternate Breaks', WINNER: 'Winner Breaks', LOSER: 'Loser Breaks' };

export default function StandaloneMatchScoring({ id, canEdit, onMatchChange }: {
  id: string; canEdit: boolean; onMatchChange?: (match: StoredStandaloneMatch | null) => void;
}) {
  const [match, setMatch] = useState<StoredStandaloneMatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [winnerOpen, setWinnerOpen] = useState(false);
  const lock = useRef(false);
  const pendingRef = useRef<Pending | null>(null);
  const latestVersion = useRef(0);

  useEffect(() => { onMatchChange?.(match); }, [match, onMatchChange]);

  const refresh = useCallback(async () => {
    const value = await getStandaloneMatch(id);
    if (value.version >= latestVersion.current) {
      latestVersion.current = value.version;
      setMatch(value);
    }
    return value;
  }, [id]);

  useEffect(() => {
    let active = true;
    latestVersion.current = 0;
    setMatch(null);
    void refresh().then((value) => {
      if (active && pendingStandaloneWinner(value.details, value.score) !== null) setWinnerOpen(true);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Unable to load the match.');
    });
    const onOnline = () => {
      if (pendingRef.current || lock.current) return;
      void refresh().catch((reason: unknown) => setError(`Unable to refresh match: ${reason instanceof Error ? reason.message : 'Network error'}`));
    };
    window.addEventListener('online', onOnline);
    return () => { active = false; window.removeEventListener('online', onOnline); };
  }, [refresh]);

  async function send(request: Pending) {
    if (lock.current) return;
    lock.current = true;
    pendingRef.current = request;
    setPending(request);
    setBusy(true);
    setError('');
    try {
      const updated = await mutateStandaloneMatch(id, request.requestId, request.version, request.command);
      if (updated.version >= latestVersion.current) {
        latestVersion.current = updated.version;
        setMatch(updated);
      }
      pendingRef.current = null;
      setPending(null);
      setWinnerOpen(request.command.action !== 'CONFIRM_WINNER' && pendingStandaloneWinner(updated.details, updated.score) !== null);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Unable to update the match.';
      if (message.includes('Match changed elsewhere')) {
        pendingRef.current = null;
        setPending(null);
        try {
          const updated = await refresh();
          setWinnerOpen(pendingStandaloneWinner(updated.details, updated.score) !== null);
          setError('The match changed elsewhere. The latest score has been loaded; review it before trying again.');
        } catch (refreshError) {
          pendingRef.current = request;
          setPending(request);
          setError(`The match changed elsewhere, but refresh failed: ${refreshError instanceof Error ? refreshError.message : 'Network error'}. Reload before scoring.`);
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

  return <section className="match-page standalone-score-section" aria-label="Match scoring">
    <h2>Match Scoring</h2>
    {error && <p className="match-error" role="alert">{error}</p>}
    {pending && !busy && <button type="button" onClick={() => void send(pending)}>Retry Last Action</button>}
    {busy && <p role="status">Saving...</p>}
    {!match && !error && <p role="status">Loading match score...</p>}
    {match && <>
      <p className="match-kicker">{match.status === 'COMPLETED' ? 'FINAL' : match.status.replace('_', ' ')} · {breakLabels[match.details.breakFormat]}</p>
      <StandaloneMatchScoreboard match={match} busy={busy} pending={Boolean(pending)}
        canEdit={canEdit && match.status === 'SCHEDULED'} winnerOpen={winnerOpen} onAction={act} onWinnerOpenChange={setWinnerOpen} />
    </>}
  </section>;
}
