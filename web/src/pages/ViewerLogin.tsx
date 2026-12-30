import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { signInWithEmail, signOutCurrentUser } from '@/lib/auth';
import { isSupabaseConfigured } from '@/lib/supabase';
import { hasViewerProfile, joinViewerComments, registerViewer } from '@/lib/viewerAuth';
import { safeReturnPath } from '@/lib/registration';
import './Login.css';

export default function ViewerLogin() {
  const navigate = useNavigate();
  const location = useLocation();
  const isPlayerPortal = (typeof window !== 'undefined' && window.location.hostname.toLowerCase() === 'players.watchtdtv.com')
    || import.meta.env.VITE_PORTAL_TARGET === 'players';
  const [mode, setMode] = useState<'sign-in' | 'register'>(
    () => !isPlayerPortal && new URLSearchParams(location.search).get('mode') === 'register' ? 'register' : 'sign-in'
  );
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [viewerLocation, setViewerLocation] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState(false);
  const destination = safeReturnPath(location.state?.returnTo)
    ?? safeReturnPath(new URLSearchParams(location.search).get('returnTo'))
    ?? (isPlayerPortal ? '/' : '/tdtv');
  // Any account can join tournaments, so a viewer (comment) profile is only needed for commenting.
  const forTournament = /^\/(join|venue|director|my-tournaments)(\/|\?|$)/.test(destination);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      if (joining) {
        await joinViewerComments(firstName, lastName);
      } else if (mode === 'register') {
        await registerViewer({ firstName, lastName, location: viewerLocation, email, password });
      } else {
        const user = await signInWithEmail(email, password);
        if (!isPlayerPortal && !forTournament && !(await hasViewerProfile(user.id))) {
          setJoining(true);
          setBusy(false);
          return;
        }
      }
      navigate(destination, { replace: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setError('');
    setBusy(true);
    try {
      await signOutCurrentUser();
      setJoining(false);
      setMessage('You have signed out.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to sign out.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-copy">
          <span className="login-eyebrow">{forTournament ? 'Tournament registration' : isPlayerPortal ? 'Player portal' : 'TDTV comments'}</span>
          <h1>{forTournament ? (mode === 'register' ? 'Create your account to join' : 'Sign in to join') : isPlayerPortal ? 'Sign in to your player account' : joining || mode === 'register' ? 'Create your viewer profile' : 'Sign in to comment'}</h1>
          <p>{forTournament ? 'Use one account for every tournament. You will return to the tournament after signing in.' : isPlayerPortal ?  'Manage your account, view your tournament history, and watch TDTV.' : 'Viewer profiles are for commenting. Viewer comments show only your first name. TD accounts can also sign in and comment under their TD name.'}</p>
        </div>
        {!isSupabaseConfigured && <div className="login-notice login-notice--warning">Sign-in is currently unavailable.</div>}
        {error && <div className="login-notice login-notice--error" role="alert">{error}</div>}
        {message && <div className="login-notice login-notice--success" role="status">{message}</div>}
        <form className="login-form" onSubmit={(event) => void submit(event)}>
          {(mode === 'register' || joining) && <>
            <div className="login-field">
              <label htmlFor="viewer-first-name">First name (visible)</label>
              <input id="viewer-first-name" value={firstName} onChange={(event) => setFirstName(event.target.value)} autoComplete="given-name" maxLength={32} required />
            </div>
            <div className="login-field">
              <label htmlFor="viewer-last-name">Last name</label>
              <input id="viewer-last-name" value={lastName} onChange={(event) => setLastName(event.target.value)} autoComplete="family-name" maxLength={100} required />
            </div>
            {!joining && <div className="login-field">
              <label htmlFor="viewer-location">Location (optional)</label>
              <input id="viewer-location" value={viewerLocation} onChange={(event) => setViewerLocation(event.target.value)} autoComplete="address-level2" maxLength={100} />
            </div>}
          </>}
          {!joining && <><div className="login-field">
            <label htmlFor="viewer-email">Email</label>
            <input id="viewer-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
          </div>
          <div className="login-field">
            <label htmlFor="viewer-password">Password</label>
            <input id="viewer-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={mode === 'register' ? 8 : 1} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required />
          </div>
          </>}
          <button type="submit" className="login-submit" disabled={!isSupabaseConfigured || busy}>
            {busy ? 'Please wait...' : joining || mode === 'register' ? (forTournament ? 'Create account' : 'Create viewer profile') : 'Sign in'}
          </button>
        </form>
        <div className="login-footer">
          {!isPlayerPortal && !joining && <button type="button" className="login-switch" onClick={() => { setMode(mode === 'register' ? 'sign-in' : 'register'); setError(''); setMessage(''); }}>
            {mode === 'register' ? 'Already have an account? Sign in' : 'Create a viewer profile'}
          </button>}
          <button type="button" className="login-switch" onClick={() => void signOut()} disabled={busy}>Sign out</button>
          <Link className="login-link" to="/tdtv">Watch TDTV</Link>
        </div>
      </div>
    </div>
  );
}
