import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

interface Report {
  basic_directors: number;
  pro_plus_directors: number;
  venue_directors: number;
  engaged_users: number;
  checkout_users: number;
  activated_users: number;
  checkout_and_activated_users: number;
  features: Array<{ feature: string; selections: number }>;
}

export default function ConversionAnalytics() {
  const [period, setPeriod] = useState('30');
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setReport(null);
    setError(null);
    if (!supabase) {
      setError('Analytics is unavailable.');
      return;
    }
    void supabase.rpc('director_conversion_report', { p_days: period === 'all' ? null : Number(period) })
      .then(({ data, error: loadError }) => {
        if (!active) return;
        if (loadError) setError(`Unable to load conversion analytics: ${loadError.message}`);
        else setReport(data as Report);
      });
    return () => { active = false; };
  }, [period]);
  return (
    <section className="admin-card">
      <h2>Director conversion analytics</h2>
      <label>Reporting period{' '}
        <select value={period} onChange={(event) => setPeriod(event.target.value)}>
          <option value="7">7 days</option><option value="30">30 days</option>
          <option value="90">90 days</option><option value="all">All time</option>
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {!report && !error && <p role="status">Loading analytics…</p>}
      {report && (
        <>
          <p>Current active directors: Basic {report.basic_directors} · Pro+ {report.pro_plus_directors} · Venue {report.venue_directors}.</p>
          <p>Unique accounts in period: upgrade engagement {report.engaged_users} · checkout starts {report.checkout_users} · verified paid activations {report.activated_users}.</p>
          <p>Checkout-to-activation: {report.checkout_users ? `${(100 * report.checkout_and_activated_users / report.checkout_users).toFixed(1)}%` : 'Unavailable'}.
            Denominator: unique accounts starting checkout in this period; numerator: those accounts also activated in this period. Events are not necessarily from the same checkout.</p>
          <h3>Premium features selected</h3>
          {report.features.length ? <ul>{report.features.map((feature) => (
            <li key={feature.feature}>{feature.feature.replace(/_/g, ' ')}: {feature.selections}</li>
          ))}</ul> : <p>No selections recorded in this period.</p>}
          <p>Activation counts come from verified Stripe reconciliation; engagement events are client-reported.</p>
        </>
      )}
    </section>
  );
}
