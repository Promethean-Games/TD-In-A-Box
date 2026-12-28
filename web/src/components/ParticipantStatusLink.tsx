import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { Player } from '@/lib/tournament';
import { issueParticipantLink, listParticipantAlertStatuses, type ParticipantAlertStatus } from '@/lib/participantStatus';
import './ParticipantStatusLink.css';

export function ParticipantStatusLink({ tournamentId, players }: { tournamentId: string; players: Player[] }) {
  const [playerId, setPlayerId] = useState('');
  const [qr, setQr] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statuses, setStatuses] = useState<Record<string, ParticipantAlertStatus>>({});
  const [statusError, setStatusError] = useState('');

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const values = await listParticipantAlertStatuses(tournamentId);
        if (active) { setStatuses(values); setStatusError(''); }
      } catch (failure) {
        if (active) {
          setStatuses({});
          setStatusError(failure instanceof Error ? failure.message : 'Unable to load notification status.');
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, [tournamentId]);

  async function createLink() {
    if (!playerId) return;
    if (!window.confirm('Creating a new private link invalidates any previous link for this player. Continue?')) return;
    setBusy(true); setError(''); setLink(''); setQr('');
    try {
      const value = await issueParticipantLink(tournamentId, playerId);
      setLink(value);
      setQr(await QRCode.toDataURL(value, { width: 280, margin: 2 }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to create the private link.');
    } finally { setBusy(false); }
  }

  return <section className="participant-status-card">
    <h3>Player notifications</h3>
    <p>Give each player their private QR code to enable alerts. Creating a replacement invalidates the previous link.</p>
    <label>Player
      <select disabled={busy} value={playerId} onChange={(event) => { setPlayerId(event.target.value); setLink(''); setQr(''); }}>
        <option value="">Select a player</option>
        {players.map((player) => <option key={player.id} value={player.id}>{player.displayName}</option>)}
      </select>
    </label>
    <button type="button" disabled={!playerId || busy} onClick={() => void createLink()}>
      {busy ? 'Creating…' : 'Create notification QR code'}
    </button>
    {error && <p role="alert">{error}</p>}
    {statusError && <p role="alert">Notification status unavailable: {statusError}</p>}
    {Object.keys(statuses).length > 0 && <ul aria-label="Player notification status">
      {players.filter((player) => statuses[player.id]).map((player) => {
        const labels: Record<ParticipantAlertStatus, string> = {
          not_enrolled: 'Not enrolled', enabled: 'Notifications enabled', queued: 'Queued',
          accepted: 'Sent to push service', failed: 'Failed', acknowledged: 'On the way'
        };
        return <li key={player.id}>{player.displayName}: {labels[statuses[player.id]]}</li>;
      })}
    </ul>}
    {qr && <img src={qr} alt="Private participant status QR code" width="280" height="280" />}
    {link && <p>Private link: <input aria-label="Private participant link" readOnly value={link} /></p>}
  </section>;
}
