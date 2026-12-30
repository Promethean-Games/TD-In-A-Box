import { useCallback, useEffect, useState, type FormEvent } from 'react';
import ConfirmDialog from '@/components/ConfirmDialog';
import QrShare from '@/components/QrShare';
import {
  joinPath, publicUrl, registrationRpc, type RegistrationRoster, type RosterEntry, type TournamentListing
} from '@/lib/registration';
import { usePolled } from '@/lib/registrationHooks';
import { reconcileRoster } from '@/lib/rosterReconcile';
import type { Player } from '@/lib/tournament';
import './Join.css';

const NOTIFICATION_LABELS: Record<RosterEntry['notifications'], string> = {
  no_account: 'No account', declined: 'Disabled by player', enabled: 'Alerts enabled',
  expired: 'Subscription expired', not_set_up: 'Setup incomplete'
};
const ALERT_LABELS: Record<NonNullable<RosterEntry['lastAlert']>, string> = {
  in_app_only: 'In-app only', queued: 'Queued', dispatched: 'Dispatched (delivery not confirmed)',
  failed: 'Failed', obsolete: 'Discarded as out of date'
};

const localInput = (value: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const isoInput = (value: string) => value ? new Date(value).toISOString() : '';
const words = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');

export default function RegistrationManager({ tournamentId, players, bracketGenerated, onRosterChange }: {
  tournamentId: string;
  players: Player[];
  bracketGenerated: boolean;
  onRosterChange: (players: Player[]) => void;
}) {
  const loadListing = useCallback(() => registrationRpc<TournamentListing>('ensure_tournament_listing', { p_tournament_id: tournamentId }), [tournamentId]);
  const loadRoster = useCallback(() => registrationRpc<RegistrationRoster>('list_tournament_registrations', { p_tournament_id: tournamentId }), [tournamentId]);
  const listing = usePolled(loadListing, 60000);
  const roster = usePolled(listing.data ? loadRoster : null, 5000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [linkTargets, setLinkTargets] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<RosterEntry | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [rules, setRules] = useState<string | null>(null);

  const entries = roster.data?.entries;
  useEffect(() => {
    if (!entries || bracketGenerated) return;
    const key = `tdiab-registration-synced:${tournamentId}`;
    let stored: string[] = [];
    try { stored = JSON.parse(window.localStorage.getItem(key) ?? '[]') as string[]; } catch { stored = []; }
    const result = reconcileRoster(players, entries, new Set(stored));
    window.localStorage.setItem(key, JSON.stringify([...result.synced]));
    if (result.changed) onRosterChange(result.players);
  }, [entries, players, bracketGenerated, tournamentId, onRosterChange]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await action();
      setMessage(typeof result === 'number' ? `${success} Recipients with accounts: ${result}.` : success);
      roster.reload();
      listing.reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to complete that action.');
    } finally {
      setBusy(false);
    }
  };
  const settings = (values: Record<string, unknown>, success: string) => void run(
    () => registrationRpc('update_tournament_listing', { p_tournament_id: tournamentId, p_settings: values }), success);
  const act = (playerId: string | null, action: string, success: string, playerName?: string) => run(
    () => registrationRpc('director_update_registration', {
      p_tournament_id: tournamentId, p_player_id: playerId, p_action: action, p_name: playerName ?? null
    }), success);
  const notify = (kind: 'final_call' | 'announcement', playerId: string | null, text: string | null) => run(
    () => registrationRpc<number>('send_tournament_notification', {
      p_tournament_id: tournamentId, p_kind: kind, p_player_id: playerId, p_message: text
    }), 'Queued.');

  const info = listing.data;
  if (!info) {
    return <details className="join-card"><summary className="join-check"><strong>Online registration</strong></summary>
      <p role="status">{listing.error ? `Online registration is unavailable: ${listing.error}` : 'Loading…'}</p></details>;
  }
  const open = info.listed && info.registrationState === 'OPEN';
  const addManual = (event: FormEvent) => {
    event.preventDefault();
    void act(null, 'add', 'Player added.', name).then(() => setName(''));
  };
  const button = (text: string, onClick: () => void, primary = false) => (
    <button type="button" className={`join-button${primary ? ' join-button--primary' : ''}`} disabled={busy} onClick={onClick}>{text}</button>
  );

  return (
    <details className="join-card" open>
      <summary className="join-check">
        <strong>Online registration · {open ? 'Open' : 'Closed'}
          {roster.data ? ` · ${roster.data.occupancy} of ${roster.data.capacity}` : ''}</strong>
      </summary>
      <div className="join-actions">
        {error && <p className="join-error" role="alert">{error}</p>}
        {roster.error && <p className="join-error" role="alert">{roster.error}</p>}
        {message && <p className="join-success" role="status">{message}</p>}
        <div className="join-row">
          {open
            ? button('Close registration', () => settings({ registrationState: 'CLOSED' }, 'Registration closed.'))
            : button('Open registration', () => settings({ listed: true, registrationState: 'OPEN' }, 'Registration is open.'), true)}
          {info.canceled
            ? button('Restore tournament', () => settings({ canceled: false }, 'Tournament restored.'))
            : button('Cancel tournament', () => setCanceling(true))}
        </div>

        <details>
          <summary className="join-check">Registration settings</summary>
          <div className="join-actions">
            <label className="join-check"><input type="checkbox" checked={info.requiresApproval} disabled={busy}
              onChange={(event) => settings({ requiresApproval: event.target.checked }, 'Saved.')} />Approve each registration</label>
            <label className="join-check"><input type="checkbox" checked={info.waitlistEnabled} disabled={busy}
              onChange={(event) => settings({ waitlistEnabled: event.target.checked }, 'Saved.')} />Offer a waitlist when full</label>
            <label className="join-field">Registration opens (optional)
              <input type="datetime-local" defaultValue={localInput(info.opensAt)}
                onBlur={(event) => { if (event.target.value !== localInput(info.opensAt)) settings({ opensAt: isoInput(event.target.value) }, 'Saved.'); }} />
            </label>
            <label className="join-field">Start time
              <input type="datetime-local" defaultValue={localInput(info.startAt)}
                onBlur={(event) => { if (event.target.value !== localInput(info.startAt)) settings({ startAt: isoInput(event.target.value) }, 'Saved.'); }} />
            </label>
            <label className="join-field">Rules (public)
              <textarea rows={4} maxLength={4000} value={rules ?? info.rules ?? ''} onChange={(event) => setRules(event.target.value)} />
            </label>
            {button('Save rules', () => settings({ rules: rules ?? info.rules ?? '' }, 'Rules saved.'))}
          </div>
        </details>

        <details>
          <summary className="join-check">Registration links and QR codes</summary>
          <div className="join-actions">
            {!info.listed && <p>Open registration to make these links public.</p>}
            <QrShare title="Tournament registration" url={publicUrl(joinPath(info.code))} />
            {info.venueSlug && <QrShare title="Venue (permanent)" url={publicUrl(`/venue/${info.venueSlug}`)} />}
            {info.directorSlug && <QrShare title="Director (permanent)" url={publicUrl(`/director/${info.directorSlug}`)} />}
          </div>
        </details>

        {Boolean(roster.data?.linkRequests.length) && <section aria-label="Account link requests">
          <h3>Account link requests</h3>
          <ul className="join-list">
            {roster.data!.linkRequests.map((request) => (
              <li key={request.id}>
                <span><strong>{request.accountName ?? 'Unnamed account'}</strong> ({request.email ?? 'no email'}) says they are “{request.claimedName}”.</span>
                <label className="join-field">Roster entry to link
                  <select value={linkTargets[request.id] ?? ''}
                    onChange={(event) => setLinkTargets((current) => ({ ...current, [request.id]: event.target.value }))}>
                    <option value="">Choose an entry…</option>
                    {roster.data!.entries.filter((entry) => !entry.linked).map((entry) =>
                      <option key={entry.playerId} value={entry.playerId}>{entry.name}</option>)}
                  </select>
                </label>
                <div className="join-row">
                  <button type="button" className="join-button join-button--primary" disabled={busy || !linkTargets[request.id]}
                    onClick={() => void run(() => registrationRpc('resolve_account_link', {
                      p_request_id: request.id, p_approve: true, p_player_id: linkTargets[request.id]
                    }), 'Account linked.')}>Approve link</button>
                  {button('Decline link', () => void run(() => registrationRpc('resolve_account_link', {
                    p_request_id: request.id, p_approve: false
                  }), 'Request declined.'))}
                </div>
              </li>
            ))}
          </ul>
        </section>}

        {!bracketGenerated && <form className="join-row" onSubmit={addManual}>
          <label className="join-field">Add walk-in player
            <input value={name} maxLength={133} required onChange={(event) => setName(event.target.value)} />
          </label>
          <button type="submit" className="join-button" disabled={busy}>Add participant</button>
        </form>}

        <form className="join-actions" onSubmit={(event) => {
          event.preventDefault();
          void notify('announcement', null, announcement).then(() => setAnnouncement(''));
        }}>
          <label className="join-field">Announcement to registered players
            <textarea rows={2} maxLength={200} required value={announcement} onChange={(event) => setAnnouncement(event.target.value)} />
          </label>
          <button type="submit" className="join-button" disabled={busy}>Send Announcement</button>
        </form>

        <ul className="join-list" aria-label="Registrations">
          {roster.data?.entries.map((entry) => (
            <li key={entry.playerId}>
              <strong>{entry.name}</strong>
              <span>
                {entry.status ? words(entry.status) : 'On roster'} · {words(entry.paymentStatus ?? 'UNPAID')} · {NOTIFICATION_LABELS[entry.notifications]}
                {entry.lastAlert ? ` · Last alert: ${ALERT_LABELS[entry.lastAlert]}` : ''}
              </span>
              {entry.acknowledged && <strong className="join-success">On the way</strong>}
              <div className="join-row">
                {(entry.status === 'PENDING' || entry.status === 'WAITLISTED' || entry.status === 'DECLINED' || entry.status === 'WITHDRAWN' || entry.status === 'REMOVED') &&
                  button(entry.status === 'WAITLISTED' ? 'Promote from waitlist' : 'Approve', () => void act(entry.playerId, 'approve', `${entry.name} confirmed.`), true)}
                {entry.status === 'PENDING' && button('Decline', () => void act(entry.playerId, 'decline', 'Registration declined.'))}
                {entry.paymentStatus === 'PAID'
                  ? button('Mark unpaid', () => void act(entry.playerId, 'unpaid', 'Marked unpaid.'))
                  : button('Mark paid', () => void act(entry.playerId, 'paid', 'Marked paid.'))}
                {entry.paymentStatus !== 'WAIVED' && button('Waive fee', () => void act(entry.playerId, 'waived', 'Entry fee waived.'))}
                {entry.linked && button('Final Call', () => void notify('final_call', entry.playerId, null))}
                {!bracketGenerated && entry.status !== 'REMOVED' && button('Remove', () => setRemoving(entry))}
              </div>
            </li>
          ))}
        </ul>
      </div>
      {removing && <ConfirmDialog title={`Remove ${removing.name}?`} message="They will be taken off the roster."
        confirmLabel="Remove" onCancel={() => setRemoving(null)}
        onConfirm={() => { const entry = removing; setRemoving(null); void act(entry.playerId, 'remove', `${entry.name} removed.`); }} />}
      {canceling && <ConfirmDialog title="Cancel this tournament?" message="Registration closes and the public page shows it as canceled."
        confirmLabel="Cancel tournament" onCancel={() => setCanceling(false)}
        onConfirm={() => { setCanceling(false); settings({ canceled: true, registrationState: 'CLOSED' }, 'Tournament canceled.'); }} />}
    </details>
  );
}
