// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminVenueDirectories from './AdminVenueDirectories';

const mocks = vi.hoisted(() => ({ listVenues: vi.fn(), listVenueManagers: vi.fn() }));
vi.mock('@/lib/adminAccounts', () => mocks);
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('read-only venue directories', () => {
  it('shows only the Venue pill for venue entities and displays unavailable fields', async () => {
    mocks.listVenues.mockResolvedValue({ total: 1, rows: [{ id: 'venue-1', name: 'Corner Hall', status: null, region: null }] });
    render(<MemoryRouter><AdminVenueDirectories kind="venues" refreshKey={0} /></MemoryRouter>);
    expect(await screen.findByText('Corner Hall')).toBeTruthy();
    const roles = within(screen.getByLabelText('Account roles'));
    expect(roles.getByText('Venue').className).toContain('account-role-pill--venue');
    expect(roles.queryByText('Venue Manager')).toBeNull();
    expect(screen.getAllByText('Unavailable')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /edit|delete|create/i })).toBeNull();
  });

  it('shows manager-only and multi-role identities, linked from authoritative roles', async () => {
    mocks.listVenueManagers.mockResolvedValue({ total: 2, rows: [
      { id: 'only', name: 'Manager Only', email: 'only@example.invalid', status: 'ACTIVE', is_visitor: false, is_director: false, venues: [] },
      { id: 'multi', name: 'Multi Manager', email: 'multi@example.invalid', status: 'ACTIVE', is_visitor: true, is_director: true, venues: [{ id: 'v', name: 'Corner Hall' }] }
    ] });
    render(<MemoryRouter><AdminVenueDirectories kind="managers" refreshKey={0} /></MemoryRouter>);
    const onlyRow = (await screen.findByText('Manager Only')).closest('tr')!;
    expect(within(onlyRow).getByText('Venue Manager').className).toContain('account-role-pill--venue-manager');
    expect(within(onlyRow).queryByText('Visitor')).toBeNull();
    expect(within(onlyRow).queryByText('TD')).toBeNull();
    expect(within(onlyRow).getByText('None recorded')).toBeTruthy();
    const multiRow = screen.getByText('Multi Manager').closest('tr')!;
    expect(within(multiRow).getByRole('link', { name: 'Visitor' }).getAttribute('href')).toBe('/admin/visitors?account=multi');
    expect(within(multiRow).getByRole('link', { name: 'TD' }).getAttribute('href')).toBe('/admin/directors?account=multi');
    expect(within(multiRow).getByText('Corner Hall')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search venue managers'), { target: { value: 'multi' } });
    await waitFor(() => expect(mocks.listVenueManagers).toHaveBeenLastCalledWith(0, 'multi', undefined));
  });

  it('opens a manager account deep link and surfaces authorization errors', async () => {
    mocks.listVenueManagers.mockRejectedValue(new Error('Trusted platform administrator required.'));
    render(<MemoryRouter initialEntries={['/admin/venue-managers?account=abc']}><AdminVenueDirectories kind="managers" refreshKey={0} /></MemoryRouter>);
    expect((await screen.findByRole('alert')).textContent).toContain('Trusted platform administrator required.');
    expect(mocks.listVenueManagers).toHaveBeenCalledWith(0, '', 'abc');
  });
});
