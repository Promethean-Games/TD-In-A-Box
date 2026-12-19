import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RevenueReport } from './AdminRevenue';
import { formatStripeAmount, parseRevenueReport } from '@/lib/adminRevenue';

const report = {
  livemode: false, start: 1797408000, end: 1800000000, activeSubscriptions: 1,
  collections: [{ currency: 'usd', gross: 1000, refunds: 200, fees: 59, net: 800 }],
  recurring: [{ currency: 'usd', monthlyMinorUnits: 1000 }]
};

describe('admin revenue', () => {
  it('renders test-mode Stripe data with the defined period and currency', () => {
    const markup = renderToStaticMarkup(<RevenueReport report={parseRevenueReport(report)} />);
    expect(markup).toContain('TEST');
    expect(markup).toContain('last 30 days');
    expect(markup).toContain('10.00');
    expect(markup).toContain('8.00');
    expect(markup).toContain('USD');
    expect(markup).toContain('before fees');
  });
  it('renders unsupported recurring data as unavailable, not zero', () => {
    const markup = renderToStaticMarkup(<RevenueReport report={{ ...report, recurring: null }} />);
    expect(markup).toContain('Unavailable');
    expect(markup).toContain('unsupported invoice, pricing, tax, or discounts');
  });
  it('rejects malformed financial data and handles zero-decimal currencies', () => {
    expect(() => parseRevenueReport({ ...report, collections: [{ currency: 'usd', gross: null }] })).toThrow();
    expect(formatStripeAmount(100, 'jpy')).toMatch(/100/);
    expect(formatStripeAmount(100, 'usd')).toContain('1.00');
  });
});
