import { useEffect, useState, type FormEvent } from 'react';
import { inviteDirector, listDirectors, reconcileDirectorBilling, sendDirectorPasswordReset, setDirectorComplimentaryTier, updateDirector, type AdminDirector } from '@/lib/adminDirectors';
import { isSubscriptionTier, type SubscriptionTier } from '@/lib/subscription';
import AccountRolePills from '@/components/AccountRolePills';
import { useSearchParams } from 'react-router-dom';

function roles(director: AdminDirector) {
  return ['TD' as const, ...(director.isVisitor ? ['VISITOR' as const] : []),
    ...(director.isVenueManager ? ['VENUE_MANAGER' as const] : [])];
}

export default function AdminDirectors({ refreshKey }: { refreshKey: number }) {
  const [params, setParams] = useSearchParams();
  const accountId = params.get('account');
  const [directors, setDirectors] = useState<AdminDirector[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<'invite' | 'edit' | null>(null);
  const [selected, setSelected] = useState<AdminDirector | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [tierDirector, setTierDirector] = useState<AdminDirector | null>(null);
  const [tier, setTier] = useState<SubscriptionTier>('BASIC');

  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(0); setQuery(search); }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void listDirectors(accountId ? 0 : page, accountId ? '' : query, accountId ?? undefined).then((result) => {
      if (active) { setDirectors(result.rows); setTotal(result.total); }
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Unable to load directors.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, query, version, refreshKey, accountId]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (mode === 'invite') {
        setMessage(await inviteDirector(name, email, username));
      } else if (selected && selected.status !== 'SUSPENDED') {
        await updateDirector(selected.id, name, username, selected.status);
        setMessage('Director account updated.');
      }
      setMode(null);
      setVersion((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update the director account.');
    } finally { setBusy(false); }
  };

  const changeStatus = async (director: AdminDirector) => {
    const deactivate = director.status === 'ACTIVE';
    if (director.status === 'SUSPENDED') return;
    if (!window.confirm(deactivate
      ? `Deactivate ${director.name}? They will lose access to their entire account, including other affiliations, but their account, tournaments, and billing records will remain. This does not cancel subscriptions.`
      : `Reactivate ${director.name}?`)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await updateDirector(director.id, director.name, director.username, deactivate ? 'INACTIVE' : 'ACTIVE');
      setMessage(deactivate ? 'Director deactivated. Billing subscriptions were not canceled.' : 'Director reactivated.');
      setVersion((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to change director status.');
    } finally { setBusy(false); }
  };

  const changeTier = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!tierDirector || !tierDirector.paidTier) return;
    if (!window.confirm(
      `Change ${tierDirector.name}'s complimentary access from ${tierDirector.complimentaryTier} to ${tier}? ` +
      `Their verified paid tier is ${tierDirector.paidTier}; higher paid access is preserved. ` +
      'This does not change or cancel Stripe billing.'
    )) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const effectiveTier = await setDirectorComplimentaryTier(tierDirector, tier);
      setMessage(`Complimentary access updated to ${tier}. Effective access: ${effectiveTier}. Stripe billing was not changed.`);
      setTierDirector(null);
      setVersion((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to change director access.');
    } finally { setBusy(false); }
  };

  const syncBilling = async (director: AdminDirector) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await reconcileDirectorBilling(director.id);
      setMessage('Billing synchronized. Review the current tiers before changing access.');
      setVersion((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to synchronize director billing.');
    } finally { setBusy(false); }
  };

  const sendPasswordReset = async (director: AdminDirector) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const email = await sendDirectorPasswordReset(director.id);
      setMessage(`Password reset email sent to ${email}.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to send the password reset email.');
    } finally { setBusy(false); }
  };

  return (
    <div className="admin-page-content">
      <p className="admin-data-note">Deactivation preserves account and tournament records and does not cancel billing subscriptions. Affiliation alone does not grant director access.</p>
      {error && <div className="admin-alert admin-alert--error" role="alert">{error}</div>}
      {message && <div className="admin-alert admin-alert--warning" role="status">{message}</div>}
      <div className="admin-toolbar">
        {accountId && <button type="button" className="admin-button admin-button--secondary" onClick={() => setParams({})}>Back to directors</button>}
        <label className="admin-search"><span>Search directors</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name" /></label>
        <button type="button" className="admin-button admin-button--primary" disabled={busy} onClick={() => {
          setName(''); setEmail(''); setUsername(''); setSelected(null); setMode('invite'); setError(''); setMessage('');
        }}>Invite director</button>
      </div>
      {mode && (
        <form className="admin-card admin-director-form" onSubmit={(event) => void submit(event)}>
          <h2>{mode === 'invite' ? 'Invite director' : <>Edit director {selected && <AccountRolePills roles={roles(selected)} userId={selected.id} current="TD" />}</>}</h2>
          <label className="admin-dialog__field"><span>Name</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required /></label>
          {mode === 'invite' &&
            <label className="admin-dialog__field"><span>Email</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required /></label>
          }
          <label className="admin-dialog__field"><span>TD username</span><input value={username} onChange={(event) => setUsername(event.target.value.toLowerCase())} pattern="[a-z0-9][a-z0-9._-]{2,29}" minLength={3} maxLength={30} required={mode === 'invite'} /></label>
          {mode === 'edit' && <p>Directors can change their sign-in email from their account page.</p>}
          <div className="admin-dialog__actions">
            <button type="button" className="admin-button admin-button--secondary" disabled={busy} onClick={() => setMode(null)}>Cancel</button>
            <button type="submit" className="admin-button admin-button--primary" disabled={busy}>{busy ? 'Saving…' : mode === 'invite' ? 'Send invitation' : 'Save changes'}</button>
          </div>
        </form>
      )}
      {tierDirector && (
        <form className="admin-card admin-director-form" onSubmit={(event) => void changeTier(event)}>
          <h2>Change complimentary access for {tierDirector.name}</h2>
          <p>Current access: {tierDirector.tier}. Paid tier: {tierDirector.paidTier}. A higher paid tier remains in effect. Billing is not changed.</p>
          <label className="admin-dialog__field"><span>Complimentary tier</span>
            <select value={tier} onChange={(event) => {
              if (isSubscriptionTier(event.target.value)) setTier(event.target.value);
            }}>
              <option value="BASIC">Basic</option><option value="PRO">Pro</option>
              <option value="PRO_PLUS">Pro+</option><option value="VENUE">Venue</option>
            </select>
          </label>
          <div className="admin-dialog__actions">
            <button type="button" className="admin-button admin-button--secondary" disabled={busy} onClick={() => setTierDirector(null)}>Cancel</button>
            <button type="submit" className="admin-button admin-button--primary" disabled={busy || tier === tierDirector.complimentaryTier}>Review change</button>
          </div>
        </form>
      )}
      {loading && <div role="status">Loading directors…</div>}
      {!loading && !error && directors.length === 0 && <p>No directors found.</p>}
      {!error && directors.length > 0 && (
        <section className="admin-card">
          <div className="admin-table-scroll"><table className="admin-table">
            <thead><tr><th>Director</th><th>Username</th><th>Plan</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{directors.map((director) => <tr key={director.id}>
              <td><div className="admin-account-name"><strong>{director.name}</strong><AccountRolePills roles={roles(director)} userId={director.id} current="TD" /></div><small>{director.email}</small></td>
              <td>{director.username ?? 'Not set'}</td><td>{director.managedDirector ? <>{director.tier}<small>Complimentary: {director.complimentaryTier}</small><small>Paid: {director.paidTier ?? 'Sync required'}</small></> : 'Managed through existing account'}</td><td>{director.status}</td>
              <td>
                {!director.managedDirector ? 'Managed through existing account' : <>
                <button type="button" className="admin-button admin-button--outline" disabled={busy || director.status === 'SUSPENDED'} onClick={() => {
                  setSelected(director); setName(director.name); setUsername(director.username ?? ''); setMode('edit'); setError(''); setMessage('');
                }}>Edit</button>{' '}
                <button type="button" className="admin-button admin-button--outline" disabled={busy}
                  onClick={() => void sendPasswordReset(director)}>Send reset email</button>{' '}
                <button type="button" className="admin-button admin-button--outline" disabled={busy || !director.billingReady}
                  title={!director.billingReady ? 'Billing synchronization is required before changing access.' : undefined}
                  onClick={() => { setTierDirector(director); setTier(director.complimentaryTier); setMode(null); setError(''); setMessage(''); }}>
                  Change access
                </button>{' '}
                {!director.billingReady && <button type="button" className="admin-button admin-button--outline" disabled={busy}
                  onClick={() => void syncBilling(director)}>Sync billing</button>}{' '}
                <button type="button" className="admin-button admin-button--danger-outline" disabled={busy || director.status === 'SUSPENDED'} onClick={() => void changeStatus(director)}>
                  {director.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
                </button>
                </>}
              </td>
            </tr>)}</tbody>
          </table></div>
          <div className="admin-pagination"><span>{total} directors</span><div>
            <button type="button" disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page + 1}</span>
            <button type="button" disabled={(page + 1) * 25 >= total || loading} onClick={() => setPage(page + 1)}>Next</button>
          </div></div>
        </section>
      )}
    </div>
  );
}
