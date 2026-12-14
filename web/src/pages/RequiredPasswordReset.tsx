import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { signOutCurrentUser, updateCurrentUserPassword } from '@/lib/auth';
import './Login.css';

export default function RequiredPasswordReset() {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await updateCurrentUserPassword(password);
      navigate('/account', { replace: true });
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setError(null);
    try {
      await signOutCurrentUser();
      navigate('/login', { replace: true });
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'Unable to sign out.');
    }
  };

  return (
    <div className="login-page">
      <section className="login-card">
        <div className="login-copy">
          <span className="login-eyebrow">One-time setup</span>
          <h1>Choose a new password</h1>
          <p>Update your temporary password before continuing to the tournament and broadcast tools.</p>
        </div>

        {error && <div className="login-notice login-notice--error" role="alert">{error}</div>}

        <form className="login-form" onSubmit={handleSubmit}>
          <div className="login-field">
            <label htmlFor="new-password">New password</label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>
          <div className="login-field">
            <label htmlFor="confirm-password">Confirm new password</label>
            <input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              required
            />
          </div>
          <button type="submit" className="login-submit" disabled={submitting}>
            {submitting ? 'Updating password…' : 'Set new password'}
          </button>
        </form>

        <div className="login-footer">
          <button type="button" className="login-switch" onClick={() => void handleSignOut()}>
            Sign out
          </button>
        </div>
      </section>
    </div>
  );
}
