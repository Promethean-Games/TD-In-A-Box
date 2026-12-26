import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it } from 'vitest';
import AdminConsole from './AdminConsole';

const adminPages = [
  ['overview', 'Platform overview'],
  ['directors', 'Directors'],
  ['visitors', 'Visitors'],
  ['venues', 'Venues'],
  ['venue-managers', 'Venue Managers'],
  ['channels', 'Channels'],
  ['tournaments', 'Tournaments'],
  ['players', 'Player Directory'],
  ['revenue', 'Revenue'],
  ['subscriptions', 'Subscriptions'],
  ['advertisements', 'Broadcast Overlays'],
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
    expect(markup).toContain('Channel 00');
    expect(markup).toContain('System channel');
    expect(markup).toContain('Manage Lobby');
    expect(markup.indexOf('Channel 00')).toBeLessThan(markup.indexOf('TDTV broadcast channels'));
    expect(markup).not.toContain('<span>Channel 00 Lobby</span>');
  });

  it('places Visitors immediately after Directors and opens the existing editor within Channels', () => {
    const navigation = renderToStaticMarkup(<StaticRouter location="/admin/visitors"><AdminConsole /></StaticRouter>);
    expect(navigation).toMatch(/<span>Directors<\/span>[\s\S]*?<span>Visitors<\/span>[\s\S]*?<span>Venues<\/span>[\s\S]*?<span>Venue Managers<\/span>[\s\S]*?<span>Channels<\/span>/);
    const editor = renderToStaticMarkup(<StaticRouter location="/admin/channels?lobby=1"><AdminConsole /></StaticRouter>);
    expect(editor).toContain('Close Lobby');
    expect(editor).toContain('Loading lobby');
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

  it('loads the Stripe financial report and the broadcast overlay manager', () => {
    const revenue = renderToStaticMarkup(
      <StaticRouter location="/admin/revenue"><AdminConsole /></StaticRouter>
    );
    const advertising = renderToStaticMarkup(
      <StaticRouter location="/admin/advertisements"><AdminConsole /></StaticRouter>
    );
    expect(revenue).toContain('Loading Stripe revenue report');
    expect(advertising).toContain('Loading global broadcast overlays');
  });
});
