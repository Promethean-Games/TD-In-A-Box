import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';
import { ADMIN_PAGE_SIZE } from '@/lib/adminDashboard';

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
  const filtered = useMemo(() => filterBroadcastChannels(broadcasts, search, status), [broadcasts, search, status]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / ADMIN_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(currentPage * ADMIN_PAGE_SIZE, (currentPage + 1) * ADMIN_PAGE_SIZE);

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
          {filtered.length === 0 ? (
            <p role="status">No broadcast channels match these filters.</p>
          ) : (
            <>
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead><tr><th>Channel</th><th>Channel ID</th><th>Tournament</th><th>Venue</th><th>Broadcast status</th><th>Updated</th></tr></thead>
                  <tbody>
                    {visible.map((entry) => (
                      <tr key={entry.broadcastId}>
                        <td><strong>Channel {entry.channelNumber}</strong></td>
                        <td>{entry.channelId}</td>
                        <td>{entry.tournamentName}</td>
                        <td>{entry.venueName || 'Unavailable'}</td>
                        <td><span className={`admin-status admin-status--${entry.status === 'LIVE' ? 'success' : entry.status === 'INTERRUPTED' ? 'danger' : 'neutral'}`}>{entry.status.replace(/_/g, ' ')}</span></td>
                        <td>{Number.isNaN(Date.parse(entry.updatedAt)) ? 'Unavailable' : new Date(entry.updatedAt).toLocaleString()}</td>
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
