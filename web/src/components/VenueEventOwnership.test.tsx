// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VenueEventOwnership, useVenueEventOwnership } from './VenueEventOwnership';

const mocks = vi.hoisted(() => ({ role: 'VENUE_ADMIN', list: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ role: mocks.role }) }));
vi.mock('@/lib/venueAdvertising', () => ({ listAdvertisingVenues: mocks.list }));

function TestForm() {
  const ownership = useVenueEventOwnership();
  return <><VenueEventOwnership {...ownership} /><output>{ownership.venueId || 'independent'}</output></>;
}

describe('event ownership selection', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.role = 'VENUE_ADMIN'; });
  it('defaults a single authorized venue and permits independent events', async () => {
    mocks.list.mockResolvedValue([{ venue_id: 'a', name: 'Parlor' }]);
    render(<TestForm />);
    await waitFor(() => expect(screen.getByRole('combobox').getAttribute('value') ?? (screen.getByRole('combobox') as HTMLSelectElement).value).toBe('a'));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } });
    expect(screen.getByText('independent')).toBeTruthy();
  });
  it('offers multiple authorized venues and defaults to independent', async () => {
    mocks.list.mockResolvedValue([{ venue_id: 'a', name: 'Parlor' }, { venue_id: 'b', name: 'Second' }]);
    render(<TestForm />);
    await screen.findByRole('option', { name: 'Second' });
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b' } });
    expect(screen.getByText('b')).toBeTruthy();
  });
  it('keeps independent directors independent without requesting venue access', () => {
    mocks.role = 'TD';
    render(<TestForm />);
    expect(screen.getByText('independent')).toBeTruthy();
    expect(mocks.list).not.toHaveBeenCalled();
  });
});
