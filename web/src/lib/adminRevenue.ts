import { supabase } from '@/lib/supabase';

export interface AdminRevenueReport {
  livemode: boolean;
  start: number;
  end: number;
  activeSubscriptions: number;
  collections: Array<{ currency: string; gross: number; refunds: number; fees: number; net: number }>;
  recurring: Array<{ currency: string; monthlyMinorUnits: number }> | null;
}

function isCurrency(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]{3}$/.test(value);
}

export function parseRevenueReport(value: unknown): AdminRevenueReport {
  if (!value || typeof value !== 'object') throw new Error('Stripe returned an invalid revenue report.');
  const report = value as Record<string, unknown>;
  if (typeof report.livemode !== 'boolean' || !Number.isSafeInteger(report.start) || !Number.isSafeInteger(report.end)
    || (report.start as number) < 0 || (report.end as number) <= (report.start as number)
    || !Number.isSafeInteger(report.activeSubscriptions) || (report.activeSubscriptions as number) < 0
    || !Array.isArray(report.collections) || !(report.recurring === null || Array.isArray(report.recurring))) {
    throw new Error('Stripe returned an invalid revenue report.');
  }
  const collections: AdminRevenueReport['collections'] = report.collections.map((item: unknown) => {
    if (!item || typeof item !== 'object') throw new Error('Stripe returned invalid collection totals.');
    const row = item as Record<string, unknown>;
    if (!isCurrency(row.currency) || ![row.gross, row.refunds, row.fees, row.net].every(Number.isSafeInteger)
      || (row.gross as number) < 0 || (row.refunds as number) < 0 || (row.fees as number) < 0
      || row.net !== (row.gross as number) - (row.refunds as number)) {
      throw new Error('Stripe returned invalid collection totals.');
    }
    return { currency: row.currency, gross: row.gross as number, refunds: row.refunds as number, fees: row.fees as number, net: row.net as number };
  });
  const recurring = report.recurring === null ? null : (report.recurring as unknown[]).map((item) => {
    if (!item || typeof item !== 'object') throw new Error('Stripe returned invalid recurring totals.');
    const row = item as Record<string, unknown>;
    if (!isCurrency(row.currency) || typeof row.monthlyMinorUnits !== 'number'
      || !Number.isFinite(row.monthlyMinorUnits) || row.monthlyMinorUnits < 0) {
      throw new Error('Stripe returned invalid recurring totals.');
    }
    return { currency: row.currency, monthlyMinorUnits: row.monthlyMinorUnits };
  });
  return {
    livemode: report.livemode, start: report.start as number, end: report.end as number,
    activeSubscriptions: report.activeSubscriptions as number, collections, recurring
  };
}

export async function loadAdminRevenue(): Promise<AdminRevenueReport> {
  if (!supabase) throw new Error('Revenue reporting requires a configured Supabase connection.');
  const { data, error } = await supabase.functions.invoke('admin-revenue', { body: {} });
  if (error) {
    if (error.context instanceof Response) {
      const body: unknown = await error.context.json().catch(() => null);
      if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
        throw new Error(body.error);
      }
    }
    throw new Error('Unable to load the Stripe revenue report.');
  }
  return parseRevenueReport(data);
}

export function formatStripeAmount(amount: number, currency: string): string {
  const upper = currency.toUpperCase();
  const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency: upper, currencyDisplay: 'code' });
  const digits = upper === 'ISK' || upper === 'UGX' ? 2 : formatter.resolvedOptions().maximumFractionDigits;
  if (digits === undefined) throw new Error('Currency precision is unavailable.');
  return new Intl.NumberFormat(undefined, {
    style: 'currency', currency: upper, currencyDisplay: 'code', minimumFractionDigits: digits, maximumFractionDigits: digits
  }).format(amount / 10 ** digits);
}
