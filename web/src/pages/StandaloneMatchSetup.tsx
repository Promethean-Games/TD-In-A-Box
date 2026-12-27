import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { v4 as uuid } from 'uuid';
import { validateStandaloneMatch, type MatchPlayer, type StandaloneMatchDetails } from '@/lib/standaloneMatch';
import { getStandaloneMatch, mutateStandaloneMatch, type StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import { canAccessEntitlement, getCurrentUser } from '@/lib/auth';
import { getMyEventSchedule, setEventSchedule } from '@/lib/tdtvEventSchedule';
import { db, type Tournament } from '@/lib/tournament';
import { saveStandaloneTournamentSnapshot } from '@/lib/tournamentSync';
import { prepareStandaloneTournament } from '@/lib/standaloneTournament';
import { toLocalDateTimeInput } from '@/lib/tournamentDate';
import { VenueEventOwnership, useVenueEventOwnership } from '@/components/VenueEventOwnership';
import './StandaloneMatch.css';

const formats: { value: StandaloneMatchDetails['breakFormat']; label: string }[] = [
  { value: 'ALTERNATE', label: 'Alternate Break' },
  { value: 'WINNER', label: 'Winner Breaks' },
  { value: 'LOSER', label: 'Loser Breaks' }
];
const games: StandaloneMatchDetails['gameType'][] = ['8-Ball', '9-Ball', '10-Ball', 'One Pocket', 'Straight Pool', 'Banks', 'Other'];

function initialDetails(): StandaloneMatchDetails {
  return {
    title: '', venue: '', city: '', state: '', scheduledStart: toLocalDateTimeInput(new Date().toISOString()),
    gameType: '8-Ball', payout: '', displayPayout: false,
    players: [{ name: '', comment: '', raceTo: 5 }, { name: '', comment: '', raceTo: 5 }],
    breakFormat: 'ALTERNATE', openingBreaker: 0
  };
}

type Pending = { tournamentId: string; requestId: string; details: StandaloneMatchDetails; version: number | null; prepare: boolean; snapshot: Tournament | null; publish: boolean; updateListing: boolean; advertisingVenueId: string | null };

export default function StandaloneMatchSetup() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const ownership = useVenueEventOwnership();
  const [details, setDetails] = useState(initialDetails);
  const [stored, setStored] = useState<StoredStandaloneMatch | null>(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const lock = useRef(false);
  const savedRequest = useRef('');
  const [publicListing, setPublicListing] = useState(false);
  const [hadListing, setHadListing] = useState(false);
  const canPublish = canAccessEntitlement(getCurrentUser(), 'broadcast.tdtv');

  useEffect(() => {
    if (!id) return;
    let active = true;
    void Promise.all([getStandaloneMatch(id), canPublish ? getMyEventSchedule(id) : Promise.resolve(null)]).then(([match, listing]) => {
      if (!active) return;
      setStored(match);
      setDetails({ ...match.details, scheduledStart: toLocalDateTimeInput(match.details.scheduledStart) });
      setPublicListing(listing?.public ?? false);
      setHadListing(listing?.public ?? false);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Unable to load the match.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, canPublish]);

  const changePlayer = (player: MatchPlayer, patch: Partial<StandaloneMatchDetails['players'][number]>) => {
    setDetails((current) => {
      const players: StandaloneMatchDetails['players'] = [{ ...current.players[0] }, { ...current.players[1] }];
      players[player] = { ...players[player], ...patch };
      return { ...current, players };
    });
  };

  async function submit(request: Pending) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setPending(request);
    setError('');
    try {
      if (savedRequest.current !== request.requestId && request.version === null) {
        if (!request.snapshot) throw new Error('The prepared tournament is missing.');
        const ownerId = getCurrentUser().id;
        const result = await saveStandaloneTournamentSnapshot(request.snapshot, 0, request.details, request.advertisingVenueId);
        if (getCurrentUser().id !== ownerId) throw new Error('The signed-in account changed while saving the match.');
        const saved = result.snapshot;
        if (!saved || result.deleted || saved.id !== request.tournamentId ||
          saved.eventType !== 'STANDALONE_MATCH' ||
          saved.players.length !== 2 ||
          saved.players.some((player, index) => player.id !== request.snapshot?.players[index]?.id) ||
          saved.matches.length !== 1 || saved.matches[0].id !== request.snapshot.matches[0].id) {
          throw new Error('Unable to verify the saved match. Review the event before retrying.');
        }
        db.setSyncRecord(ownerId, {
          ...saved, sync: { ownerId, revision: result.revision, generation: 0, dirty: false, deleted: false }
        }, saved.id);
      } else if (savedRequest.current !== request.requestId && request.version !== null) {
        await mutateStandaloneMatch(request.tournamentId, request.requestId, request.version, { action: 'EDIT', details: request.details });
      }
      savedRequest.current = request.requestId;
      if (request.updateListing) await setEventSchedule(request.tournamentId, request.details.scheduledStart, request.publish);
      setPending(null);
      navigate(request.prepare ? `/tournament/${request.tournamentId}?standalone=1&prepare=1` : '/', { replace: true });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Unable to save the match.';
      if (message.includes('Match changed elsewhere')) {
        setPending(null);
        setError('This match changed elsewhere. Reload the page to review the latest details before editing.');
      } else {
        setError(`${message} Retry the same request to avoid creating a duplicate.`);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id && (ownership.loading || ownership.error)) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const date = new Date(details.scheduledStart);
    const preparedDetails = { ...details, scheduledStart: details.scheduledStart && !Number.isNaN(date.getTime()) ? date.toISOString() : '' };
    const errors = validateStandaloneMatch(preparedDetails);
    if (errors.length) { setError(errors.join(' ')); return; }
    try {
      const tournamentId = id ?? uuid();
      void submit({ tournamentId, requestId: uuid(), details: preparedDetails, version: stored?.version ?? null,
        snapshot: id ? null : prepareStandaloneTournament(tournamentId, preparedDetails),
        prepare: submitter instanceof HTMLButtonElement && submitter.value === 'prepare',
        publish: publicListing, updateListing: publicListing || hadListing, advertisingVenueId: ownership.venueId || null });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to prepare the match.');
    }
  }

  if (loading) return <main className="match-page"><p role="status">Loading match...</p></main>;
  if (id && !stored) return <main className="match-page"><p role="alert">{error}</p><Link to="/">Return to Dashboard</Link></main>;
  if (stored && stored.status !== 'SCHEDULED') return <main className="match-page"><p>This match is no longer scheduled and cannot be edited.</p><Link to={`/match/${id}`}>Return to match</Link></main>;
  return (
    <main className="match-page">
      <h1>{id ? 'Edit Match' : 'Broadcast a Match'}</h1>
      <p>Enter two players manually. No player accounts or registration are required.</p>
      {error && <p className="match-error" role="alert">{error}</p>}
      {pending && !busy && <button type="button" onClick={() => void submit(pending)}>Retry Save</button>}
      <form onSubmit={onSubmit}>
        <fieldset disabled={busy || Boolean(pending) || (!id && (ownership.loading || Boolean(ownership.error)))}>
          {!id && <VenueEventOwnership {...ownership} />}
          <section className="match-section">
            <h2>Match Details</h2>
            <div className="match-fields">
              <label>Match title <input maxLength={120} value={details.title} placeholder={`${details.players[0].name.trim() || 'Player 1'} vs. ${details.players[1].name.trim() || 'Player 2'}`} onChange={(e) => setDetails({ ...details, title: e.target.value })} /></label>
              <label>Date and start time <input type="datetime-local" required value={details.scheduledStart} onChange={(e) => setDetails({ ...details, scheduledStart: e.target.value })} /></label>
              <label>Venue <input required maxLength={100} value={details.venue} onChange={(e) => setDetails({ ...details, venue: e.target.value })} /></label>
              <label>City <input maxLength={100} value={details.city} onChange={(e) => setDetails({ ...details, city: e.target.value })} /></label>
              <label>State <input maxLength={100} value={details.state} onChange={(e) => setDetails({ ...details, state: e.target.value })} /></label>
              <label>Game type <select value={details.gameType} onChange={(e) => setDetails({ ...details, gameType: e.target.value as StandaloneMatchDetails['gameType'] })}>{games.map((game) => <option key={game}>{game}</option>)}</select></label>
              <label>Private payout <input value={details.payout} maxLength={500} placeholder="$500" onChange={(e) => setDetails({ ...details, payout: e.target.value })} onBlur={() => {
                const amount = details.payout.trim().replace(/[$,]/g, '');
                if (/^\d+(?:\.\d{1,2})?$/.test(amount)) {
                  setDetails((current) => ({ ...current, payout: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(amount)) }));
                }
              }} /><small>Payout is private and will not appear on the public broadcast.</small></label>
            </div>
            {canPublish && <label className="match-public-choice"><input type="checkbox" checked={publicListing}
              onChange={(event) => {
                if (!event.target.checked && hadListing && !window.confirm('Remove this match from the public TDTV Guide?')) return;
                setPublicListing(event.target.checked);
              }} /> Publish this schedule on the TDTV Guide</label>}
            {canPublish && <p>Public scheduling does not reserve a broadcast channel. Payout remains private.</p>}
          </section>
          <section className="match-section">
            <h2>Players</h2>
            <div className="match-players">
              {([0, 1] as const).map((player) => (
                <div className="match-player" key={player}>
                  <h3>Player {player + 1}</h3>
                  <label>Name <input required maxLength={100} value={details.players[player].name} onChange={(e) => changePlayer(player, { name: e.target.value })} /></label>
                  <label>Comment (optional) <input maxLength={40} placeholder={player === 0 ? 'Fargo 503' : 'APA 6'} value={details.players[player].comment} onChange={(e) => changePlayer(player, { comment: e.target.value })} /></label>
                  <span>Race to</span>
                  <div className="match-stepper">
                    <button type="button" aria-label={`Decrease player ${player + 1} race`} disabled={details.players[player].raceTo <= 1} onClick={() => changePlayer(player, { raceTo: details.players[player].raceTo - 1 })}>−</button>
                    <output aria-live="polite">{details.players[player].raceTo}</output>
                    <button type="button" aria-label={`Increase player ${player + 1} race`} disabled={details.players[player].raceTo >= 11} onClick={() => changePlayer(player, { raceTo: details.players[player].raceTo + 1 })}>+</button>
                  </div>
                </div>
              ))}
            </div>
          </section>
          <section className="match-section">
            <h2>Break Format</h2>
            <fieldset className="match-radios"><legend>Break format</legend>{formats.map((format) => <label key={format.value}><input type="radio" name="breakFormat" checked={details.breakFormat === format.value} onChange={() => setDetails({ ...details, breakFormat: format.value })} />{format.label}</label>)}</fieldset>
            <fieldset className="match-radios"><legend>Opening breaker</legend>{([0, 1] as const).map((player) => <label key={player}><input type="radio" name="openingBreaker" checked={details.openingBreaker === player} onChange={() => setDetails({ ...details, openingBreaker: player })} />{details.players[player].name || `Player ${player + 1}`}</label>)}</fieldset>
          </section>
          <section className="match-section">
            <h2>Match Summary</h2>
            <p>{details.players.map((player, index) => `${player.name || `Player ${index + 1}`}${player.comment ? ` (${player.comment})` : ''} — Race to ${player.raceTo}`).join(' vs. ')}</p>
            <p>{details.gameType} · {formats.find((format) => format.value === details.breakFormat)?.label}</p>
          </section>
          <div className="match-actions">
            <button type="submit" value="save">Save Match</button>
            <button type="submit" value="prepare">Start Broadcast</button>
            <Link to={id ? `/match/${id}` : '/'}>Cancel</Link>
          </div>
        </fieldset>
      </form>
      {busy && <p role="status">Saving match...</p>}
    </main>
  );
}
