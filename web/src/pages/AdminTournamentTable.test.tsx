import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StaticRouter } from 'react-router-dom/server';
import type { AdminTournament } from '@/lib/adminDashboard';
import AdminConsole, { TournamentTable } from './AdminConsole';

const tournament: AdminTournament = {
  id: 'tournament-1',
  owner_id: 'director-1',
  director_email: null,
  name: 'Test tournament',
  format: 'SINGLE_ELIMINATION',
  status: 'ACTIVE',
  table_count: 2,
  is_template: false,
  venue_id: null,
  tournament_date: null,
  location: null,
  total_payout: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  player_count: 0
};
const columns = {
  directorId: true, date: true, day: true, time: true,
  directorEmail: true, location: true, totalPayout: true
};

describe('admin tournament table', () => {
  it('offers the Director ID column toggle, enabled by default', () => {
    const markup = renderToStaticMarkup(
      <StaticRouter location="/admin/tournaments"><AdminConsole /></StaticRouter>
    );
    expect(markup).toMatch(/<input type="checkbox" checked=""\/>Director ID/);
  });

  it('renders the camera count, including zero, and the optional director ID', () => {
    const markup = renderToStaticMarkup(
      <TournamentTable tournaments={[tournament]} visibleColumns={columns} cameraCounts={{ 'tournament-1': 0 }} />
    );
    expect(markup).toContain('<th>Cameras</th>');
    expect(markup).toContain('<td>0</td>');
    expect(markup).toContain('<th>Director ID</th>');
    expect(markup).toContain('<td>director-1</td>');
  });

  it('hides the director header and value together and does not fabricate unavailable counts', () => {
    const markup = renderToStaticMarkup(
      <TournamentTable tournaments={[tournament]} visibleColumns={{ ...columns, directorId: false }} cameraCounts={null} />
    );
    expect(markup).not.toContain('Director ID');
    expect(markup).not.toContain('director-1');
    expect(markup).toContain('<td>Unavailable</td>');
  });
});
