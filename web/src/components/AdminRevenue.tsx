import { useEffect, useState, type ReactNode } from 'react';
import { Activity, ArrowDownToLine, CreditCard, Users } from 'lucide-react';
import { formatStripeAmount, loadAdminRevenue, type AdminRevenueReport } from '@/lib/adminRevenue';

function Metric({ label, value, detail, icon }: { label: string; value: string; detail: string; icon: ReactNode }) {
  return <article className="admin-stat admin-stat--static">
    <span className="admin-stat__icon">{icon}</span><span>{label}</span><strong>{value}</strong><small>{detail}</small>
  </article>;
}

export function RevenueReport({ report }: { report: AdminRevenueReport }) {
  const amounts = (field: 'gross' | 'refunds' | 'fees' | 'net') =>
    report.collections.length ? report.collections.map((row) => formatStripeAmount(row[field], row.currency)).join(' · ') : 'No activity';
  const recurring = report.recurring === null ? 'Unavailable'
    : report.recurring.length ? report.recurring.map((row) => formatStripeAmount(row.monthlyMinorUnits, row.currency)).join(' · ')
      : 'No active paid subscriptions';
  return <>
    <div className="admin-data-note">
      Read-only Stripe {report.livemode ? 'LIVE' : 'TEST'} mode. Collections use balance transactions created during the last 30 days
      ({new Date(report.start * 1000).toLocaleString()} to {new Date(report.end * 1000).toLocaleString()}).
      Pending and available transactions are included. Amounts are grouped by Stripe balance currency and include tax; no additional currency conversion is applied.
    </div>
    <div className="admin-stats-grid admin-stats-grid--revenue">
      <Metric label="Monthly recurring revenue" value={recurring}
        detail={report.recurring === null ? 'Unavailable: at least one active subscription has an unpaid or unsupported invoice, pricing, tax, or discounts.' : 'Paid, active subscriptions; annual prices normalized monthly.'} icon={<CreditCard />} />
      <Metric label="Gross charge activity" value={amounts('gross')} detail="Stripe charge-category balance transactions, including tax." icon={<ArrowDownToLine />} />
      <Metric label="Refunds / net activity" value={`${amounts('refunds')} / ${amounts('net')}`} detail="Refunds in this period; net is before processing fees." icon={<Activity />} />
      <Metric label="Active subscriptions" value={String(report.activeSubscriptions)} detail="Stripe active status; excludes trials." icon={<Users />} />
    </div>
    <section className="admin-card">
      <div className="admin-card__heading"><div><h2>Balance activity by currency</h2><p>Account-wide Stripe charge and refund activity, not accounting profit. Disputes and other adjustments are not included. Fees are those attached to these transactions only.</p></div></div>
      {report.collections.length === 0 ? <p>No charge or refund activity in this period.</p> : (
        <div className="admin-table-scroll"><table className="admin-table">
          <thead><tr><th>Currency</th><th>Gross</th><th>Refunds</th><th>Net before fees</th><th>Processing fees</th></tr></thead>
          <tbody>{report.collections.map((row) => <tr key={row.currency}>
            <td>{row.currency.toUpperCase()}</td><td>{formatStripeAmount(row.gross, row.currency)}</td>
            <td>{formatStripeAmount(row.refunds, row.currency)}</td><td>{formatStripeAmount(row.net, row.currency)}</td>
            <td>{formatStripeAmount(row.fees, row.currency)}</td>
          </tr>)}</tbody>
        </table></div>
      )}
    </section>
  </>;
}

export default function AdminRevenue({ refreshKey }: { refreshKey: number }) {
  const [report, setReport] = useState<AdminRevenueReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setReport(null);
    setError('');
    void loadAdminRevenue().then((data) => { if (active) setReport(data); })
      .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Unable to load revenue.'); });
    return () => { active = false; };
  }, [refreshKey]);
  return <div className="admin-page-content">
    {error ? <div className="admin-alert admin-alert--error" role="alert">{error}</div>
      : report ? <RevenueReport report={report} /> : <p role="status">Loading Stripe revenue report...</p>}
  </div>;
}
