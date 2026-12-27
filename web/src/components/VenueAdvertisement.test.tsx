// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import VenueAdvertisement from './VenueAdvertisement';

vi.mock('@/lib/venueAdvertising', () => ({ venueAssetUrl: (path: string | null) => path ? `https://assets.example/${path}` : null }));

describe('venue advertisement', () => {
  afterEach(cleanup);
  it('uses the platform creative independently when a venue creative fails', () => {
    render(<VenueAdvertisement id="TDTV-08" placement={{
      placement_id: 'TDTV-08', desktop_path: 'venue/desktop.png', mobile_path: 'venue/mobile.png',
      destination_url: 'https://venue.example', alt_text: 'Venue promotion'
    }} />);
    const image = screen.getByAltText('Venue promotion');
    expect(image.getAttribute('src')).toBe('https://assets.example/venue/desktop.png');
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://venue.example');
    fireEvent.error(image);
    expect(screen.getByAltText(/Par for the Course/).getAttribute('src')).toContain('par-for-the-course-desktop.png');
    expect(screen.getByRole('link').getAttribute('href')).toContain('play.google.com');
  });
  it('shows the default placement when none is configured', () => {
    render(<VenueAdvertisement id="TDTV-03" />);
    expect(screen.getByRole('link').getAttribute('href')).toContain('play.google.com');
  });
});
