import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import ConfirmDialog from '@/components/ConfirmDialog';
import NotificationEnrollment from '@/components/NotificationEnrollment';
import PlayerDetailsForm, { avatarUrl } from '@/components/PlayerDetailsForm';
import PublicBracket from '@/components/PublicBracket';
import { signOutCurrentUser } from '@/lib/auth';
import {
  REGISTRATION_STATE_LABELS, canJoin, formatWhen, joinPath, registrationRpc, signInPath,
  type MyTournament, type ParticipantProfile, type PublicBracket as Bracket, type TournamentCard
} from '@/lib/registration';
import { usePolled, useSessionUser } from '@/lib/registrationHooks';
import '@/components/Join.css';

const label = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');

export default function JoinTournament() {
  const code = (useParams().code ?? '').toUpperCase();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const user = useSessionUser();
  const userId = user?.id;

  const loadCard = useCallback(() => registrationRpc<TournamentCard | null>('get_public_tournament', { p_code: code }), [code]);
  const loadMine = useCallback(() => registrationRpc<MyTournament | null>('get_my_tournament', { p_code: code }), [code]);
  const loadProfile = useCallback(() => registrationRpc<ParticipantProfile>('get_my_participant_profile'), []);
  const card = usePolled(loadCard, 15000);
  const mine = usePolled(userId ? loadMine : null, 8000);
  const profile = usePolled(userId ? loadProfile : null, 600000);
  const [showBracket, setShowBracket] = useState(false);
  const loadBracket = useCallback(() => registrationRpc<Bracket>('get_public_tournament_bracket', { p_code: code }), [code]);
  const bracket = usePolled(showBracket ? loadBracket : null, 10000);

  const [panel, setPanel] = useState<'none' | 'details' | 'claim' | 'settings'>('none');
  const [claimName, setClaimName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [notificationLabel, setNotificationLabel] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void avatarUrl(profile.data?.avatarPath ?? null).then((url) => { if (active) setAvatar(url); });
    return () => { active = false; };
  }, [profile.data?.avatarPath]);

  useEffect(() => {
    if (userId && params.get('intent') === 'claim') setPanel('claim');
    if (userId && profile.data) setClaimName((current) => current || [profile.data?.firstName, profile.data?.lastName].filter(Boolean).join(' '));
  }, [userId, params, profile.data]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(''); setMessage('');
    try {
      await action();
      setMessage(success);
      mine.reload();
      card.reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const register = async () => {
    const status = await registrationRpc<string>('register_for_tournament', { p_code: code });
    setPanel('none');
    setMessage(status === 'WAITLISTED' ? 'You are on the waitlist.'
      : status === 'PENDING' ? 'Request sent. The director will confirm your spot.' : 'You are registered.');
    mine.reload();
    card.reload();
  };

  const join = () => {
    if (!user) { navigate(signInPath(`${joinPath(code)}?intent=join`, true)); return; }
    const saved = profile.data?.saved;
    const first = profile.data?.firstName || user.firstName;
    const last = profile.data?.lastName || user.lastName;
    if (!saved && !(first && last)) { setPanel('details'); return; }
    setBusy(true); setError(''); setMessage('');
    void (async () => {
      if (!saved) await registrationRpc('save_my_participant_profile', { p_first: first, p_last: last });
      await register();
    })().catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Unable to register.'))
      .finally(() => setBusy(false));
  };

  const signOut = () => void run(async () => {
    await signOutCurrentUser();
    setPanel('none');
  }, 'You have signed out.');

  const claim = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await registrationRpc('request_account_link', { p_code: code, p_name: claimName });
      setPanel('none');
    }, 'Request sent. The director must approve it before your account is linked.');
  };

  if (card.data === undefined) {
    return <div className="join-page"><p role="status">{card.error || 'Loading tournament…'}</p></div>;
  }
  if (!card.data) {
    return (
      <div className="join-page">
        <div className="join-card"><h1>Tournament not found</h1><p>Check the link or ask the tournament director.</p>
          <Link className="join-button" to="/tdtv">Watch TDTV</Link></div>
      </div>
    );
  }

  const tournament = card.data;
  const registration = mine.data?.registration ?? null;
  const active = Boolean(registration && ['PENDING', 'CONFIRMED', 'WAITLISTED'].includes(registration.status));
  const match = mine.data?.match ?? null;
  const canWithdraw = active && !tournament.bracketAvailable &&
    !['IN_PROGRESS', 'COMPLETED', 'CANCELED'].includes(tournament.registrationState);
  const openSettings = () => setPanel((value) => value === 'settings' ? 'none' : 'settings');

  return (
    <div className="join-page">
      <header className="join-card">
        <h1>{tournament.name}</h1>
        <p className={`join-badge join-badge--${tournament.registrationState.toLowerCase()}`}>{REGISTRATION_STATE_LABELS[tournament.registrationState]}</p>
        <p>{[tournament.venueName, tournament.city, tournament.state].filter(Boolean).join(' · ')}</p>
        <p>{formatWhen(tournament)}</p>
        {tournament.registrationState === 'ADVANCE' && tournament.opensAt && <p>Registration opens {new Date(tournament.opensAt).toLocaleString()}</p>}
        {user && <div className="join-row"><span className="join-muted">Signed in as {[user.firstName, user.lastName].join(' ').trim() || 'your account'}</span>
          <button type="button" className="join-button" disabled={busy} onClick={signOut}>Sign out</button></div>}
      </header>

      {error && <p className="join-error" role="alert">{error}</p>}
      {message && <p className="join-success" role="status">{message}</p>}
      {mine.error && <p className="join-error" role="alert">{mine.error}</p>}

      {registration && (
        <section className="join-card" aria-label="My tournament">
          {avatar && <img className="join-avatar" src={avatar} alt="" />}
          <h2>{registration.name}</h2>
          <p className={`join-badge join-badge--${registration.status.toLowerCase()}`}>{label(registration.status)}</p>
          <dl className="join-facts">
            <div><dt>Payment</dt><dd>{label(registration.paymentStatus)}</dd></div>
            <div><dt>Notifications</dt><dd>{notificationLabel || 'Checking…'}</dd></div>
            {match && <>
              <div><dt>Opponent</dt><dd>{match.opponent ?? 'To be decided'}</dd></div>
              <div><dt>Table</dt><dd>{match.table ?? 'Not assigned yet'}</dd></div>
              <div><dt>Race</dt><dd>{match.race ?? 'Ask the director'}</dd></div>
              <div><dt>Bracket position</dt><dd>{[match.stage && label(match.stage), `Round ${match.round}`].filter(Boolean).join(' · ')}</dd></div>
              <div><dt>Score</dt><dd>{match.score ?? 'Not reported'}</dd></div>
              <div><dt>Status</dt><dd>{label(match.state)}</dd></div>
            </>}
            {mine.data?.record && <div><dt>Record</dt><dd>{mine.data.record.wins} won · {mine.data.record.losses} lost</dd></div>}
            {mine.data?.finish != null && <div><dt>Finish</dt><dd>{mine.data.finish}</dd></div>}
          </dl>
          <div className="join-actions">
            {match?.table && (match.acknowledged
              ? <p className="join-success">The director knows you&apos;re on your way.</p>
              : <button type="button" className="join-button join-button--primary" disabled={busy}
                  onClick={() => void run(() => registrationRpc('acknowledge_table_assignment', { p_code: code }), "Thanks — you're marked on your way.")}>
                  I&apos;m On My Way</button>)}
            <button type="button" className="join-button" aria-expanded={panel === 'settings'} onClick={openSettings}>Notification Settings</button>
            {canWithdraw && <button type="button" className="join-button" disabled={busy} onClick={() => setConfirmWithdraw(true)}>Withdraw Registration</button>}
          </div>
        </section>
      )}

      {userId && active && <NotificationEnrollment key={userId} userId={userId} code={code} settingsOpen={panel === 'settings'} onState={setNotificationLabel} />}

      <div className="join-actions">
        {!active && canJoin(tournament.registrationState) &&
          <button type="button" className="join-button join-button--primary" onClick={join}
            disabled={busy || user === undefined || Boolean(user && (!profile.data && !profile.error || mine.data === undefined && !mine.error))}>
            {tournament.registrationState === 'WAITLIST' ? 'Join Waitlist' : 'Join Tournament'}
          </button>}
        <button type="button" className="join-button" aria-expanded={showBracket} onClick={() => setShowBracket((value) => !value)}>View Bracket</button>
        <Link className="join-button" to={tournament.liveChannelId ? `/tdtv/channel/${encodeURIComponent(tournament.liveChannelId)}` : '/tdtv'}>Watch Live</Link>
        {!active && <button type="button" className="join-button" onClick={() => {
          if (!user) navigate(signInPath(`${joinPath(code)}?intent=claim`)); else setPanel('claim');
        }}>I&apos;m Already Registered</button>}
      </div>

      {userId && panel === 'details' &&
        <PlayerDetailsForm userId={userId} profile={profile.data ?? { firstName: user?.firstName, lastName: user?.lastName }}
          submitLabel="Save and Join" onSubmit={async () => { await register(); profile.reload(); }} />}

      {userId && panel === 'claim' && (mine.data?.linkRequest === 'PENDING'
        ? <p className="join-success">Your link request is waiting for the director.</p>
        : <form className="join-card" onSubmit={claim}>
          <h2>Find my entry</h2>
          <p>Enter your name as the director added it. The director approves every link.</p>
          <label className="join-field">Name on the roster
            <input value={claimName} maxLength={100} required onChange={(event) => setClaimName(event.target.value)} />
          </label>
          <button type="submit" className="join-button join-button--primary" disabled={busy}>Ask the director to link me</button>
        </form>)}

      {showBracket && <section className="join-card" aria-label="Bracket"><h2>Bracket</h2>
        {bracket.data ? <PublicBracket bracket={bracket.data} playerId={registration?.playerId} /> : <p role="status">{bracket.error || 'Loading bracket…'}</p>}
      </section>}

      {Boolean(mine.data?.notifications.length) && <section className="join-card" aria-label="Updates">
        <h2>Your updates</h2>
        <ul className="join-list">
          {mine.data!.notifications.map((item) => <li key={item.id}><strong>{item.title}</strong><span>{item.body}</span>
            <span className="join-muted">{new Date(item.createdAt).toLocaleString()}</span></li>)}
        </ul>
      </section>}

      <section className="join-card" aria-label="Tournament details">
        <h2>Details</h2>
        <dl className="join-facts">
          <div><dt>Entry fee</dt><dd>{tournament.entryFee == null || tournament.entryFee === '' ? 'Ask the director' : `$${tournament.entryFee}`}</dd></div>
          <div><dt>Game</dt><dd>{tournament.game ?? '—'}</dd></div>
          <div><dt>Format</dt><dd>{tournament.format ? label(tournament.format) : '—'}</dd></div>
          <div><dt>Winners race</dt><dd>{tournament.winnersRaceTo ?? '—'}</dd></div>
          <div><dt>Losers race</dt><dd>{tournament.losersRaceTo ?? '—'}</dd></div>
          <div><dt>Players</dt><dd>{tournament.registered} of {tournament.capacity}</dd></div>
          <div><dt>Director</dt><dd>{tournament.directorSlug
            ? <Link to={`/director/${tournament.directorSlug}`}>{tournament.directorName ?? 'Tournament Director'}</Link>
            : tournament.directorName ?? '—'}</dd></div>
          {tournament.venueSlug && <div><dt>Venue</dt><dd><Link to={`/venue/${tournament.venueSlug}`}>{tournament.venueName}</Link></dd></div>}
        </dl>
        {tournament.rules && <><h3>Rules</h3><p style={{ whiteSpace: 'pre-wrap' }}>{tournament.rules}</p></>}
        <Link className="join-button" to="/my-tournaments">My tournaments and history</Link>
      </section>

      {confirmWithdraw && <ConfirmDialog title="Withdraw registration?" message="Your spot will be released to another player."
        confirmLabel="Withdraw" onCancel={() => setConfirmWithdraw(false)}
        onConfirm={() => { setConfirmWithdraw(false); void run(() => registrationRpc('withdraw_registration', { p_code: code }), 'Your registration was withdrawn.'); }} />}
    </div>
  );
}
