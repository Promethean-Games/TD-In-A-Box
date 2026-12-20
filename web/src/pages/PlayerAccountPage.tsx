import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  getCurrentUser,
  signOutCurrentUser,
  updateCurrentUserPassword,
  updateCurrentUserProfile
} from '@/lib/auth';
import './Login.css';

export default function PlayerAccountPage() {
  const navigate = useNavigate();
  const [user, setUser] = useState(() => getCurrentUser());
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user.id === 'guest-user') navigate('/login', { replace: true });
  }, [navigate, user.id]);

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const updated = await updateCurrentUserProfile(name, email);
      setUser(updated);
      setName(updated.name);
      setEmail(updated.email);
      setNotice('Player account profile saved.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save player account.');
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await updateCurrentUserPassword(password);
      setPassword('');
      setNotice('Password updated.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update password.');
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    setError('');
    try {
      await signOutCurrentUser();
      navigate('/login', { replace: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to sign out.');
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-copy">
          <span className="login-eyebrow">Player account</span>
          <h1>{user.name}</h1>
          <p>Manage your verified player profile and password.</p>
        </div>
        {error && <div className="login-notice login-notice--error" role="alert">{error}</div>}
        {notice && <div className="login-notice login-notice--success" role="status">{notice}</div>}
        <form className="login-form" onSubmit={(event) => void saveProfile(event)}>
          <div className="login-field">
            <label htmlFor="player-name">Player name</label>
            <input id="player-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required />
          </div>
          <div className="login-field">
            <label htmlFor="player-email">Email</label>
            <input id="player-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
          </div>
          <button type="submit" className="login-submit" disabled={busy}>Save profile</button>
        </form>
        <form className="login-form" onSubmit={(event) => void changePassword(event)}>
          <div className="login-field">
            <label htmlFor="player-password">New password</label>
            <input id="player-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} autoComplete="new-password" required />
          </div>
          <button type="submit" className="login-submit" disabled={busy || password.length < 8}>Update password</button>
        </form>
        <div className="login-footer">
          <Link className="login-link" to="/tdtv">Watch TDTV and comment</Link>
          <button type="button" className="login-switch" onClick={() => void signOut()} disabled={busy}>Sign out</button>
        </div>
      </div>
    </div>
  );
}
