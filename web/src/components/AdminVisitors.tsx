import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import AccountRolePills from '@/components/AccountRolePills';
import { listVisitors, type AdminVisitor } from '@/lib/adminAccounts';

function date(value: string | null): string {
  if (!value || Number.isNaN(Date.parse(value))) return 'Unavailable';
  return new Date(value).toLocaleString();
}

export default function AdminVisitors({ refreshKey }: { refreshKey: number }) {
  const [params, setParams] = useSearchParams();
  const accountId = params.get('account');
  const [rows, setRows] = useState<AdminVisitor[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('');
  const [descending, setDescending] = useState(false);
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
    void listVisitors(accountId ? 0 : page, accountId ? '' : query, accountId ? '' : role, descending, accountId ?? undefined)
      .then((result) => { if (active) { setRows(result.rows); setTotal(result.total); } })
      .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Unable to load visitors.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accountId, page, query, role, descending, refreshKey]);

  return <div className="admin-page-content">
    <p className="admin-data-note">Visitor profiles are independent of director registration. Comment counts include currently retained comments only.</p>
    {error && <div className="admin-alert admin-alert--error" role="alert">{error}</div>}
    {accountId ? <button className="admin-button admin-button--secondary" type="button" onClick={() => setParams({})}>Back to visitors</button> :
      <div className="admin-toolbar">
        <label className="admin-search"><span>Search visitors</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or email" /></label>
        <label className="admin-select-label"><span>Role</span><select value={role} onChange={(event) => { setRole(event.target.value); setPage(0); }}>
          <option value="">All roles</option><option value="VISITOR">Visitor</option><option value="TD">TD</option>
          <option value="VENUE_MANAGER">Venue Manager</option>
        </select></label>
        <label className="admin-select-label"><span>Sort by name</span><select value={descending ? 'desc' : 'asc'} onChange={(event) => { setDescending(event.target.value === 'desc'); setPage(0); }}>
          <option value="asc">A–Z</option><option value="desc">Z–A</option>
        </select></label>
      </div>}
    {loading && <div role="status">Loading visitors…</div>}
    {!loading && !error && rows.length === 0 && <p>No visitors found.</p>}
    {!loading && !error && rows.length > 0 && <section className="admin-card">
      <div className="admin-table-scroll"><table className="admin-table">
        <thead><tr><th>Visitor</th><th>Status</th><th>Registered</th><th>Last sign-in</th><th>Retained comments</th><th>Details</th></tr></thead>
        <tbody>{rows.map((visitor) => <tr key={visitor.user_id}>
          <td><div className="admin-account-name"><span className="admin-avatar" aria-hidden="true">{(visitor.first_name[0] + visitor.last_name[0]).toUpperCase()}</span>
            <strong>{visitor.first_name} {visitor.last_name}</strong>
            <AccountRolePills roles={[
              'VISITOR',
              ...(visitor.is_director ? ['TD' as const] : []),
              ...(visitor.is_venue_manager ? ['VENUE_MANAGER' as const] : [])
            ]} userId={visitor.user_id} current="VISITOR" /></div>
            <small>{visitor.email}</small>{accountId && <small>Account ID: {visitor.user_id}</small>}</td>
          <td>{visitor.status}</td><td>{date(visitor.created_at)}</td><td>{date(visitor.last_sign_in)}</td><td>{visitor.comment_count}</td>
          <td>{!accountId && <button className="admin-button admin-button--secondary" type="button" onClick={() => setParams({ account: visitor.user_id })}>View details</button>}</td>
        </tr>)}</tbody>
      </table></div>
      {!accountId && <div className="admin-pagination"><span>{total} visitors</span><div>
        <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page + 1}</span><button type="button" disabled={(page + 1) * 25 >= total} onClick={() => setPage(page + 1)}>Next</button>
      </div></div>}
    </section>}
  </div>;
}
