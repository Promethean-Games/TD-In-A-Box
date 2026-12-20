import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { assignAdminBroadcastChannel, type TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';
import { ADMIN_PAGE_SIZE } from '@/lib/adminDashboard';

const optionalColumns = [
  { id: 'channelId', label: 'Channel ID' },
  { id: 'tournament', label: 'Tournament title' },
  { id: 'venue', label: 'Venue' },
  { id: 'status', label: 'Broadcast status' },
  { id: 'updated', label: 'Last updated' }
] as const;
type OptionalColumn = typeof optionalColumns[number]['id'];

export function filterBroadcastChannels(entries: TdtvBroadcastDirectoryEntry[], search: string, status: string) {
  const term = search.trim().toLocaleLowerCase();
  return entries.filter((entry) => (
    (!status || entry.status === status) &&
    (!term || [entry.channelNumber, entry.channelId, entry.tournamentName, entry.venueName]
      .some((value) => value.toLocaleLowerCase().includes(term)))
  ));
}

export default function AdminBroadcastChannels({ broadcasts, loaded, error }: {
  broadcasts: TdtvBroadcastDirectoryEntry[];
  loaded: boolean;
  error: string;
}) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [visibleColumns, setVisibleColumns] = useState<Record<OptionalColumn, boolean>>({
    channelId: true, tournament: true, venue: true, status: true, updated: true
  });
  const [editing, setEditing] = useState<{ entry: TdtvBroadcastDirectoryEntry; channelId: string; channelNumber: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [notice, setNotice] = useState('');
  const filtered = useMemo(() => filterBroadcastChannels(broadcasts, search, status), [broadcasts, search, status]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / ADMIN_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(currentPage * ADMIN_PAGE_SIZE, (currentPage + 1) * ADMIN_PAGE_SIZE);

  const saveAssignment = async () => {
    if (!editing || saving) return;
    setSaving(true);
    setEditError('');
    try {
      await assignAdminBroadcastChannel(editing.entry.broadcastId, editing.channelId.trim(), editing.channelNumber.trim(), editing.entry.updatedAt);
      setEditing(null);
      setNotice('Broadcast channel assignment saved.');
    } catch (saveError) {
      setEditError(saveError instanceof Error ? saveError.message : 'Unable to assign this broadcast.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="admin-card" aria-label="TDTV broadcast channels">
      <div className="admin-card__heading">
        <div>
          <h2>TDTV broadcast channels</h2>
          <p>Published broadcast sessions, including live channels. This directory is separate from shared channel records below.</p>
        </div>
      </div>
      {error ? (
        <div className="admin-alert admin-alert--error" role="alert">Broadcast directory: {error}</div>
      ) : !loaded ? (
        <p role="status">Broadcast directory unavailable or loading.</p>
      ) : (
        <>
          <div className="admin-toolbar admin-broadcast-filters">
            <label className="admin-search">
              <Search size={18} aria-hidden="true" />
              <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }}
                aria-label="Search broadcasts" placeholder="Channel, tournament, or venue" />
            </label>
            <label className="admin-select-label">
              <span>Broadcast status</span>
              <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0); }}>
                <option value="">All statuses</option>
                <option value="LIVE">Live</option>
                <option value="STANDBY">Standby</option>
                <option value="SCHEDULED">Scheduled</option>
                <option value="INTERRUPTED">Interrupted</option>
                <option value="ENDED">Ended</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </label>
          </div>
          <fieldset className="admin-tournament-columns" aria-label="Broadcast channel table columns">
            <legend>Show columns</legend>
            {optionalColumns.map((column) => (
              <label key={column.id}>
                <input type="checkbox" checked={visibleColumns[column.id]}
                  onChange={(event) => setVisibleColumns((current) => ({ ...current, [column.id]: event.target.checked }))} />
                {column.label}
              </label>
            ))}
          </fieldset>
          <p>Only scheduled or standby broadcasts can be reassigned. The destination must be unoccupied.</p>
          {notice && <p role="status">{notice}</p>}
          {editError && <div className="admin-alert admin-alert--error" role="alert">{editError}</div>}
          {filtered.length === 0 ? (
            <p role="status">No broadcast channels match these filters.</p>
          ) : (
            <>
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead><tr><th>Channel</th>{optionalColumns.map((column) => visibleColumns[column.id] && <th key={column.id}>{column.label}</th>)}<th>Actions</th></tr></thead>
                  <tbody>
                    {visible.map((entry) => (
                      <tr key={entry.broadcastId}>
                        <td>{editing?.entry.broadcastId === entry.broadcastId ? (
                          <div className="admin-channel-edit">
                            <label>Channel ID <input aria-label="New channel ID" maxLength={64} value={editing.channelId} onChange={(event) => setEditing({ ...editing, channelId: event.target.value })} /></label>
                            <label>Channel number <input aria-label="New channel number" inputMode="numeric" maxLength={12} value={editing.channelNumber} onChange={(event) => setEditing({ ...editing, channelNumber: event.target.value })} /></label>
                          </div>
                        ) : <strong>Channel {entry.channelNumber}</strong>}</td>
                        {visibleColumns.channelId && <td>{entry.channelId}</td>}
                        {visibleColumns.tournament && <td>{entry.tournamentName}</td>}
                        {visibleColumns.venue && <td>{entry.venueName || 'Unavailable'}</td>}
                        {visibleColumns.status && <td><span className={`admin-status admin-status--${entry.status === 'LIVE' ? 'success' : entry.status === 'INTERRUPTED' ? 'danger' : 'neutral'}`}>{entry.status.replace(/_/g, ' ')}</span></td>}
                        {visibleColumns.updated && <td>{Number.isNaN(Date.parse(entry.updatedAt)) ? 'Unavailable' : new Date(entry.updatedAt).toLocaleString()}</td>}
                        <td>{editing?.entry.broadcastId === entry.broadcastId ? (
                          <><button className="admin-button admin-button--primary" type="button" disabled={saving} onClick={() => void saveAssignment()}>{saving ? 'Saving…' : 'Save'}</button>{' '}
                            <button className="admin-button admin-button--secondary" type="button" disabled={saving} onClick={() => { setEditing(null); setEditError(''); }}>Cancel</button></>
                        ) : (
                          <button className="admin-button admin-button--secondary" type="button" disabled={saving || (entry.status !== 'SCHEDULED' && entry.status !== 'STANDBY')}
                            title={entry.status !== 'SCHEDULED' && entry.status !== 'STANDBY' ? 'Only scheduled or standby broadcasts can be reassigned.' : undefined}
                            onClick={() => { setNotice(''); setEditError(''); setEditing({ entry, channelId: entry.channelId, channelNumber: entry.channelNumber }); }}>
                            Assign channel
                          </button>
                        )}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="admin-pagination">
                <span>{currentPage * ADMIN_PAGE_SIZE + 1}–{Math.min((currentPage + 1) * ADMIN_PAGE_SIZE, filtered.length)} of {filtered.length}</span>
                <div>
                  <button type="button" aria-label="Previous broadcast page" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={17} /></button>
                  <span>Page {currentPage + 1} of {pageCount}</span>
                  <button type="button" aria-label="Next broadcast page" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}><ChevronRight size={17} /></button>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
