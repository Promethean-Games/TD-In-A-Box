import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  getAuthenticatedAppUser, signOutCurrentUser, updateCurrentUserPassword,
  type AppUser
} from '@/lib/auth';
import {
  clearPlayerWatchHistory, getPlayerTournamentHistory, getPlayerWatchHistory, requestPlayerEmailChange,
  type PlayerTournamentHistory, type PlayerWatchHistory
} from '@/lib/playerDashboard';
import { supabase } from '@/lib/supabase';
import './Login.css';
import './PlayerAccountPage.css';

export default function PlayerAccountPage() {
  const navigate = useNavigate();
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [watched, setWatched] = useState<PlayerWatchHistory[] | null>(null);
  const [tournaments, setTournaments] = useState<PlayerTournamentHistory[] | null>(null);
  const [watchError, setWatchError] = useState('');
  const [tournamentError, setTournamentError] = useState('');

  useEffect(() => {
    let active = true;
    const loadAccount = async () => {
      if (!supabase) throw new Error('Player sign-in is not configured.');
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw new Error(`Unable to verify your sign-in: ${sessionError.message}`);
      if (!data.session) return null;
      return getAuthenticatedAppUser();
    };
    void loadAccount().then((current) => {
      if (!active) return;
      if (!current || current.id === 'guest-user') {
        navigate('/login', { replace: true });
        return;
      }
      setUser(current);
      setEmail(current.email);
      void getPlayerWatchHistory().then((rows) => { if (active) setWatched(rows); })
        .catch((failure: unknown) => { if (active) setWatchError(failure instanceof Error ? failure.message : 'Unable to load watch history.'); });
      void getPlayerTournamentHistory().then((rows) => { if (active) setTournaments(rows); })
        .catch((failure: unknown) => { if (active) setTournamentError(failure instanceof Error ? failure.message : 'Unable to load tournament history.'); });
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Unable to verify your sign-in.');
    }).finally(() => { if (active) setLoading(false); });
    const subscription = supabase?.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' && active) navigate('/login', { replace: true });
    });
    return () => { active = false; subscription?.data.subscription.unsubscribe(); };
  }, [navigate]);

  const saveEmail = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user) return;
    setError(''); setNotice(''); setBusy(true);
    try {
      if (email.trim().toLowerCase() === user.email.toLowerCase()) {
        setNotice('Your email address has not changed.');
      } else {
        await requestPlayerEmailChange(email);
        setEmail(user.email);
        setNotice('Email change requested. Check your email and follow the confirmation instructions.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update email.');
    } finally { setBusy(false); }
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(''); setNotice(''); setBusy(true);
    try {
      setUser(await updateCurrentUserPassword(password));
      setPassword('');
      setNotice('Password updated.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update password.');
    } finally { setBusy(false); }
  };

  const signOut = async () => {
    setBusy(true); setError('');
    try {
      await signOutCurrentUser();
      navigate('/login', { replace: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to sign out.');
      setBusy(false);
    }
  };

  const clearHistory = async () => {
    setBusy(true); setWatchError('');
    try {
      await clearPlayerWatchHistory();
      setWatched([]);
      setNotice('Watch history cleared.');
    } catch (failure) {
      setWatchError(failure instanceof Error ? failure.message : 'Unable to clear watch history.');
    } finally { setBusy(false); }
  };

  if (!user) return <div className="login-page"><div className="login-card">
    {error ? <div className="login-notice login-notice--error" role="alert">{error}</div> : <p>{loading ? 'Checking your account...' : 'Redirecting to sign in...'}</p>}
  </div></div>;

  return (
    <div className="player-dashboard">
      <header className="player-dashboard__header">
        <div><span className="login-eyebrow">Player portal</span><h1>Welcome, {user.name}</h1><p>Your account and TDTV activity.</p></div>
        <div className="player-dashboard__actions"><Link to="/tdtv">Watch TDTV</Link><button type="button" onClick={() => void signOut()} disabled={busy}>Sign out</button></div>
      </header>
      {error && <div className="login-notice login-notice--error" role="alert">{error}</div>}
      {notice && <div className="login-notice login-notice--success" role="status">{notice}</div>}
      <div className="player-dashboard__grid">
        <section className="player-dashboard__card">
          <h2>Recently watched</h2>
          <p>Streams watched while signed in are saved to your account, across devices. The latest 50 are kept.</p>
          {watchError ? <p role="alert">{watchError}</p> : watched === null ? <p>Loading...</p> : watched.length === 0 ? <p>No streams watched yet.</p> :
            <ul>{watched.map((stream) => <li key={stream.broadcast_id}><strong>{stream.title}</strong><span>Watched {new Date(stream.last_watched_at).toLocaleString()}</span>
              {stream.is_live ? <Link to={`/tdtv/channel/${encodeURIComponent(stream.channel_id)}`}>Watch live</Link> : <span>Stream ended or unavailable</span>}</li>)}</ul>}
          {watched && watched.length > 0 && <button type="button" onClick={() => void clearHistory()} disabled={busy}>Clear watch history</button>}
        </section>
        <section className="player-dashboard__card">
          <h2>Tournament history</h2>
          <p>Tournaments appear when a director links your account to your player entry and the tournament synchronizes.</p>
          {tournamentError ? <p role="alert">{tournamentError}</p> : tournaments === null ? <p>Loading...</p> : tournaments.length === 0 ? <p>No linked tournaments yet.</p> :
            <ul>{tournaments.map((tournament) => <li key={`${tournament.tournament_id}-${tournament.player_name}`}><strong>{tournament.tournament_name}</strong>
              <span>{tournament.player_name} · {tournament.status.replace(/_/g, ' ')} · {tournament.wins} wins / {tournament.losses} losses</span></li>)}</ul>}
        </section>
        <section className="player-dashboard__card">
          <h2>Account settings</h2>
          <form className="login-form" onSubmit={(event) => void saveEmail(event)}>
            <div className="login-field"><label htmlFor="player-email">Email</label><input id="player-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></div>
            <button type="submit" className="login-submit" disabled={busy}>Change email</button>
          </form>
          <form className="login-form" onSubmit={(event) => void changePassword(event)}>
            <div className="login-field"><label htmlFor="player-password">New password</label><input id="player-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} autoComplete="new-password" required /></div>
            <button type="submit" className="login-submit" disabled={busy || password.length < 8}>Update password</button>
          </form>
        </section>
      </div>
    </div>
  );
}
