// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminVisitors from './AdminVisitors';
import AccountRolePills from './AccountRolePills';

const listVisitors = vi.hoisted(() => vi.fn());
vi.mock('@/lib/adminAccounts', () => ({ listVisitors }));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('admin visitor directory', () => {
  it('shows dual roles, retained comments, account details and filtering controls', async () => {
    listVisitors.mockResolvedValue({ total: 1, rows: [{
      user_id: 'user-1', first_name: 'Alice', last_name: 'Example', email: 'alice@example.invalid',
      status: 'ACTIVE', created_at: '2026-01-01T00:00:00Z', last_sign_in: null,
      is_director: true, is_venue_manager: true, comment_count: 0
    }] });
    render(<MemoryRouter><AdminVisitors refreshKey={0} /></MemoryRouter>);
    expect(await screen.findByText('Alice Example')).toBeTruthy();
    const roles = within(screen.getByLabelText('Account roles'));
    expect(roles.getByText('Visitor')).toBeTruthy();
    expect(roles.getByText('TD')).toBeTruthy();
    expect(roles.getByRole('link', { name: 'TD' }).getAttribute('href')).toBe('/admin/directors?account=user-1');
    expect(roles.getByText('Venue Manager')).toBeTruthy();
    expect(roles.getByRole('link', { name: 'Venue Manager' }).getAttribute('href')).toBe('/admin/venue-managers?account=user-1');
    expect(screen.getByText('alice@example.invalid')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View details' }));
    await waitFor(() => expect(listVisitors).toHaveBeenLastCalledWith(0, '', '', false, 'user-1'));
    expect(await screen.findByText('Account ID: user-1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to visitors' }));
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'TD' } });
    await waitFor(() => expect(listVisitors).toHaveBeenLastCalledWith(0, '', 'TD', false, undefined));
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'VENUE_MANAGER' } });
    await waitFor(() => expect(listVisitors).toHaveBeenLastCalledWith(0, '', 'VENUE_MANAGER', false, undefined));
  });

  it('surfaces directory authorization failures', async () => {
    listVisitors.mockRejectedValue(new Error('Trusted platform administrator required.'));
    render(<MemoryRouter><AdminVisitors refreshKey={0} /></MemoryRouter>);
    expect((await screen.findByRole('alert')).textContent).toContain('Trusted platform administrator required.');
  });

  it('renders all role pills and a visitor account link', () => {
    render(<MemoryRouter><AccountRolePills roles={['TD', 'VISITOR', 'VENUE_MANAGER', 'VENUE']} userId="abc" current="TD" /></MemoryRouter>);
    expect(screen.getByText('TD')).toBeTruthy();
    expect(screen.getByText('Venue Manager')).toBeTruthy();
    expect(screen.getByText('Venue')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Visitor' }).getAttribute('href')).toBe('/admin/visitors?account=abc');
  });
});
