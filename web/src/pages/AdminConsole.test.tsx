import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it } from 'vitest';
import AdminConsole from './AdminConsole';

const adminPages = [
  ['overview', 'Platform overview'],
  ['channels', 'Channels'],
  ['tournaments', 'Tournaments'],
  ['players', 'Player Directory'],
  ['revenue', 'Revenue'],
  ['subscriptions', 'Subscriptions'],
  ['advertisements', 'Advertisements'],
  ['moderation', 'Moderation'],
  ['audit-logs', 'Audit Logs'],
  ['settings', 'Platform Settings']
] as const;

describe('platform administration navigation', () => {
  it('renders the broadcast directory independently of shared channel records', () => {
    const markup = renderToStaticMarkup(
      <StaticRouter location="/admin/channels"><AdminConsole /></StaticRouter>
    );
    expect(markup).toContain('TDTV broadcast channels');
    expect(markup).toContain('Shared channel records');
  });

  it.each(adminPages)('renders the %s deep link as %s', (path, title) => {
    const markup = renderToStaticMarkup(
      <StaticRouter location={`/admin/${path}`}>
        <AdminConsole />
      </StaticRouter>
    );

    expect(markup).toMatch(new RegExp(`<h1[^>]*>${title}</h1>`));
    expect(markup).toContain('aria-current="page"');
  });

  it('renders incomplete financial and campaign capabilities as unavailable', () => {
    const revenue = renderToStaticMarkup(
      <StaticRouter location="/admin/revenue"><AdminConsole /></StaticRouter>
    );
    const advertising = renderToStaticMarkup(
      <StaticRouter location="/admin/advertisements"><AdminConsole /></StaticRouter>
    );
    expect(revenue).toContain('Monthly recurring revenue');
    expect(revenue).toContain('Financial reporting is not yet enabled');
    expect(advertising).toContain('Campaign management is not configured');
  });
});
