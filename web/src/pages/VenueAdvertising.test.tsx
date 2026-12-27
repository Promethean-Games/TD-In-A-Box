// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import VenueAdvertising from './VenueAdvertising';
import { assignAdvertisingEvent, savePlacement } from '@/lib/venueAdvertising';

vi.mock('@/store/tournamentStore', () => ({
  useTournamentStore: (selector: (value: object) => unknown) => selector({
    tournaments: [{ id: 'event-1', name: 'Sample event' }]
  })
}));
vi.mock('@/lib/venueAdvertising', () => ({
  PLACEMENTS: [{ id: 'TDTV-08', name: 'Below comments', dimensions: '970 × 90 desktop; 320 × 50 mobile' }],
  listAdvertisingVenues: vi.fn().mockResolvedValue([{ venue_id: 'venue-1', name: 'The Parlor Room' }]),
  getAdvertisingSettings: vi.fn().mockResolvedValue({ branding: null, placements: [] }),
  assignAdvertisingEvent: vi.fn().mockResolvedValue(undefined),
  saveBranding: vi.fn(), savePlacement: vi.fn().mockResolvedValue(undefined),
  uploadVenueAsset: vi.fn(), validateHttpsUrl: (url: string) => url.startsWith('https://'),
  venueAssetUrl: (path: string | null) => path ? `https://assets.example/${path}` : null
}));
vi.mock('@/lib/venuePortal', () => ({
  listVenuePortalVenues: vi.fn().mockResolvedValue([{
    id: 'venue-1', name: 'The Parlor Room', slug: 'parlor', contactEmail: null,
    region: null, status: 'ACTIVE', canManage: true
  }])
}));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ role: 'VENUE_ADMIN' }) }));

describe('venue advertising management', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); });
  it('explicitly assigns an event and saves an individual placement', async () => {
    render(<VenueAdvertising />);
    const select = await screen.findByLabelText('Event');
    fireEvent.change(select, { target: { value: 'event-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Assign event' }));
    await waitFor(() => expect(assignAdvertisingEvent).toHaveBeenCalledWith('venue-1', 'event-1'));
    fireEvent.change(screen.getByLabelText('Destination URL'), { target: { value: 'https://example.com' } });
    fireEvent.change(screen.getByLabelText('Image alt text'), { target: { value: 'The Parlor Room' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save placement' }));
    await waitFor(() => expect(savePlacement).toHaveBeenCalledWith('venue-1', expect.objectContaining({
      placement_id: 'TDTV-08', destination_url: 'https://example.com', alt_text: 'The Parlor Room'
    })));
  });
});
