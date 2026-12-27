import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { isSupabaseConfigured } from '@/lib/supabase';
import { TDTV_PUBLIC_ORIGIN } from '@/lib/tdtvDomain';
import {
  canAccessDirectorPortal,
  getCurrentUser,
  getVenuePortalUser,
  hasTrustedPlatformAdminSession,
  registerExistingDirector,
  signInWithEmail,
  signOutCurrentUser,
  signUpWithEmail
} from '@/lib/auth';
import './Login.css';

interface LoginProps {
  portalTarget?: 'app' | 'directors' | 'admin' | 'venue';
}

export default function Login({ portalTarget = 'app' }: LoginProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<'sign-in' | 'create-account' | 'existing-account'>('sign-in');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(
    typeof location.state?.portalError === 'string' ? location.state.portalError : null
  );
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [signedIn, setSignedIn] = useState(() => getCurrentUser().id !== 'guest-user');

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setMessage(null);

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setSubmitting(true);

    try {
      if (mode === 'sign-in') {
        const user = await signInWithEmail(email, password);
        setSignedIn(true);
        if (portalTarget === 'directors' && (!canAccessDirectorPortal(user) ||
          (user.role === 'PLATFORM_ADMIN' && !(await hasTrustedPlatformAdminSession())))) {
          throw new Error(
            'Your account does not currently have active director access.'
          );
        }
        if (
          portalTarget === 'admin' &&
          (
            user.role !== 'PLATFORM_ADMIN' ||
            !(await hasTrustedPlatformAdminSession())
          )
        ) {
          await signOutCurrentUser();
          setSignedIn(false);
          throw new Error('This account is not authorized to access the Admin portal.');
        }
        if (portalTarget === 'venue' && !(await getVenuePortalUser())) {
          throw new Error('This account does not have active Venue Manager or platform administrator access.');
        }
        navigate(portalTarget === 'admin' ? '/admin' : '/');
      } else if (mode === 'existing-account') {
        const user = await registerExistingDirector(email, password, username);
        setSignedIn(true);
        if (portalTarget === 'directors' && !canAccessDirectorPortal(user)) {
          setMessage('Director affiliation registered. Your existing account access is unchanged; director portal access requires authorization.');
        } else {
          navigate(portalTarget === 'directors' ? '/' : '/account');
        }
      } else {
        const result = await signUpWithEmail(email, password, username);
        setMessage(
          result.requiresEmailConfirmation
            ? 'Profile created. Check your email for the confirmation link before signing in.'
            : 'Account created. You are now signed in.'
        );
        if (!result.requiresEmailConfirmation) {
          navigate(portalTarget === 'directors' ? '/' : '/account');
        }
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to complete authentication.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      await signOutCurrentUser();
      setSignedIn(false);
      setMessage('You have signed out.');
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'Unable to sign out.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-copy">
          <span className="login-eyebrow">          {portalTarget === 'admin' ? 'Restricted administration' : portalTarget === 'venue' ? 'Venue Manager access' : 'Secure access'}</span>
          <h1>
            {mode === 'sign-in'
              ? portalTarget === 'admin'
                ? 'Sign in to TDTV Admin'
                : portalTarget === 'venue' ? 'Sign in to Venue Manager' : 'Sign in to the TD portal'
              : 'Create your TD profile'}
          </h1>
          <p>
            {portalTarget === 'admin'
              ? 'Access is restricted to authorized platform administrators.'
              : portalTarget === 'venue'
                ? 'Use your existing account. Access requires an authorized Venue Manager assignment and an active Venue subscription, or a trusted platform administrator account.'
                : 'Use your email to sign in. New TD profiles require a unique username, password, and email confirmation.'}
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="login-notice login-notice--warning">
            Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to continue.
          </div>
        )}

        {error && <div className="login-notice login-notice--error" role="alert">{error}</div>}
        {message && <div className="login-notice login-notice--success">{message}</div>}

        <form className="login-form" onSubmit={handleSubmit}>
          {mode !== 'sign-in' && portalTarget !== 'admin' && (
            <div className="login-field">
              <label htmlFor="username">TD username</label>
              <input
                id="username"
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value.toLowerCase())}
                placeholder="Choose a username"
                minLength={3}
                maxLength={30}
                pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}"
                autoComplete="username"
                required
              />
            </div>
          )}

          <div className="login-field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
            />
          </div>

          <div className="login-field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Password"
              minLength={6}
              autoComplete={mode === 'create-account' ? 'new-password' : 'current-password'}
              required
            />
          </div>

          <button type="submit" className="login-submit" disabled={!isSupabaseConfigured || submitting}>
            {submitting ? 'Please wait...' : mode === 'sign-in' ? 'Sign In' : mode === 'existing-account' ? 'Register as a director' : 'Create Account'}
          </button>
        </form>

        <div className="login-footer">
          {signedIn && (
            <button type="button" className="login-switch" onClick={handleSignOut} disabled={submitting}>
              Sign Out
            </button>
          )}
          {portalTarget !== 'admin' && portalTarget !== 'venue' && (
            <button
              type="button"
              className="login-switch"
              onClick={() => {
                setMode(mode === 'sign-in' ? 'create-account' : 'sign-in');
                setError(null);
                setMessage(null);
              }}
            >
              {mode === 'sign-in' ? 'Need a TD profile? Create one' : 'Already registered? Sign in'}
            </button>
          )}
          {portalTarget !== 'admin' && portalTarget !== 'venue' && mode === 'create-account' && (
            <button type="button" className="login-switch" onClick={() => { setMode('existing-account'); setError(null); setMessage(null); }}>
              Use an existing platform account
            </button>
          )}
          {portalTarget === 'app' ? (
            <Link to="/" className="login-link">Return home</Link>
          ) : (
            <a href={`${TDTV_PUBLIC_ORIGIN}/`} className="login-link" target="_blank" rel="noopener noreferrer">Watch TDTV</a>
          )}
        </div>
      </div>
    </div>
  );
}
