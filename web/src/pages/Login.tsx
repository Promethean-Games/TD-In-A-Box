import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isSupabaseConfigured } from '@/lib/supabase';
import {
  isAuthorizedPlatformAdminEmail,
  hasTrustedPlatformAdminSession,
  signInWithEmail,
  signOutCurrentUser,
  signUpWithEmail
} from '@/lib/auth';
import './Login.css';

interface LoginProps {
  portalTarget?: 'app' | 'directors' | 'admin';
}

export default function Login({ portalTarget = 'app' }: LoginProps) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'sign-in' | 'create-account'>('sign-in');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setMessage(null);

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (portalTarget === 'admin' && !isAuthorizedPlatformAdminEmail(email)) {
      setError('The Admin portal only accepts the authorized platform administrator account.');
      return;
    }

    setSubmitting(true);

    try {
      if (mode === 'sign-in') {
        const user = await signInWithEmail(email, password);
        if (
          portalTarget === 'admin' &&
          (
            user.role !== 'PLATFORM_ADMIN' ||
            !isAuthorizedPlatformAdminEmail(user.email) ||
            !(await hasTrustedPlatformAdminSession())
          )
        ) {
          await signOutCurrentUser();
          throw new Error('This account is not authorized to access the Admin portal.');
        }
        navigate(portalTarget === 'admin' ? '/admin' : portalTarget === 'directors' ? '/' : '/account');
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

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-copy">
          <span className="login-eyebrow">{portalTarget === 'admin' ? 'Restricted administration' : 'Secure access'}</span>
          <h1>
            {mode === 'sign-in'
              ? portalTarget === 'admin' ? 'Sign in to TD in a Box Admin' : 'Sign in to the TD portal'
              : 'Create your TD profile'}
          </h1>
          <p>
            {portalTarget === 'admin'
              ? 'Access is restricted to the verified info@promethean-games.com platform administrator account.'
              : 'Use your email to sign in. New TD profiles require a unique username, password, and email confirmation.'}
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="login-notice login-notice--warning">
            Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to continue.
          </div>
        )}

        {error && <div className="login-notice login-notice--error">{error}</div>}
        {message && <div className="login-notice login-notice--success">{message}</div>}

        <form className="login-form" onSubmit={handleSubmit}>
          {mode === 'create-account' && portalTarget !== 'admin' && (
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
              placeholder={portalTarget === 'admin' ? 'info@promethean-games.com' : 'you@example.com'}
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
              autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
              required
            />
          </div>

          <button type="submit" className="login-submit" disabled={!isSupabaseConfigured || submitting}>
            {submitting ? 'Please wait...' : mode === 'sign-in' ? 'Sign In' : 'Create Account'}
          </button>
        </form>

        <div className="login-footer">
          {portalTarget !== 'admin' && (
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
          <Link
            to={portalTarget === 'app' ? '/' : 'https://watchtdtv.com/'}
            className="login-link"
          >
            {portalTarget === 'app' ? 'Return home' : 'Watch TDTV'}
          </Link>
        </div>
      </div>
    </div>
  );
}
