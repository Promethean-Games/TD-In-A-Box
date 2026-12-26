import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import AccountRolePills from '@/components/AccountRolePills';
import { listVenues, listVenueManagers, type AdminVenue, type AdminVenueManager } from '@/lib/adminAccounts';

export default function AdminVenueDirectories({ kind, refreshKey }: { kind: 'venues' | 'managers'; refreshKey: number }) {
  const [params, setParams] = useSearchParams();
  const accountId = kind === 'managers' ? params.get('account') : null;
  const [venues, setVenues] = useState<AdminVenue[]>([]);
  const [managers, setManagers] = useState<AdminVenueManager[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(0); setQuery(search); }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setVenues([]);
    setManagers([]);
    const request = kind === 'venues'
      ? listVenues(page, query).then((result) => { if (active) { setVenues(result.rows); setTotal(result.total); } })
      : listVenueManagers(accountId ? 0 : page, accountId ? '' : query, accountId ?? undefined)
        .then((result) => { if (active) { setManagers(result.rows); setTotal(result.total); } });
    void request.catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Unable to load directory.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [kind, page, query, accountId, refreshKey]);

  const label = kind === 'venues' ? 'venues' : 'venue managers';
  return <div className="admin-page-content">
    <p className="admin-data-note">Read-only records. Manager venue assignments are shown only when a corresponding venue exists.</p>
    {error && <div className="admin-alert admin-alert--error" role="alert">{error}</div>}
    {accountId
      ? <button type="button" className="admin-button admin-button--secondary" onClick={() => setParams({})}>Back to venue managers</button>
      : <div className="admin-toolbar"><label className="admin-search"><span>Search {label}</span>
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={kind === 'venues' ? 'Venue name' : 'Name or email'} />
      </label></div>}
    {loading && <div role="status">Loading {label}…</div>}
    {!loading && !error && total === 0 && <p>No {label} found.</p>}
    {!loading && !error && total > 0 && <section className="admin-card">
      <div className="admin-table-scroll"><table className="admin-table">
        {kind === 'venues' ? <>
          <thead><tr><th>Venue</th><th>Status</th><th>Region</th></tr></thead>
          <tbody>{venues.map((venue) => <tr key={venue.id}>
            <td><div className="admin-account-name"><strong>{venue.name}</strong><AccountRolePills roles={['VENUE']} current="VENUE" /></div><small>{venue.id}</small></td>
            <td>{venue.status || 'Unavailable'}</td><td>{venue.region || 'Unavailable'}</td>
          </tr>)}</tbody>
        </> : <>
          <thead><tr><th>Venue manager</th><th>Status</th><th>Assigned venues</th></tr></thead>
          <tbody>{managers.map((manager) => <tr key={manager.id}>
            <td><div className="admin-account-name"><strong>{manager.name}</strong><AccountRolePills roles={[
              'VENUE_MANAGER', ...(manager.is_visitor ? ['VISITOR' as const] : []), ...(manager.is_director ? ['TD' as const] : [])
            ]} userId={manager.id} current="VENUE_MANAGER" /></div><small>{manager.email}</small>{accountId && <small>Account ID: {manager.id}</small>}</td>
            <td>{manager.status}</td><td>{manager.venues.length ? manager.venues.map((venue) => venue.name).join(', ') : 'None recorded'}</td>
          </tr>)}</tbody>
        </>}
      </table></div>
      {!accountId && <div className="admin-pagination"><span>{total} {label}</span><div>
        <button type="button" disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page + 1}</span>
        <button type="button" disabled={loading || (page + 1) * 25 >= total} onClick={() => setPage(page + 1)}>Next</button>
      </div></div>}
    </section>}
  </div>;
}
