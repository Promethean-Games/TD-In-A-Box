import { useEffect, useState } from 'react';
import { getCurrentUser } from '@/lib/auth';
import { resolvePortalTarget } from '@/lib/portal';
import { listAdvertisingVenues, type AdvertisingVenue } from '@/lib/venueAdvertising';

export function useVenueEventOwnership() {
  const venuePortal = resolvePortalTarget(
    typeof window === 'undefined' ? '' : window.location.hostname,
    import.meta.env.VITE_PORTAL_TARGET
  ) === 'venue';
  const [venues, setVenues] = useState<AdvertisingVenue[]>([]);
  const [venueId, setVenueId] = useState('');
  const [loading, setLoading] = useState(getCurrentUser().role === 'VENUE_ADMIN');
  const [error, setError] = useState('');
  useEffect(() => {
    if (getCurrentUser().role !== 'VENUE_ADMIN') return;
    let active = true;
    void listAdvertisingVenues().then((items) => {
      if (!active) return;
      setVenues(items);
      setVenueId(venuePortal ? items[0]?.venue_id ?? '' : items.length === 1 ? items[0].venue_id : '');
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Unable to verify venue access.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [venuePortal]);
  return { venues, venueId, setVenueId, loading, error };
}

export function VenueEventOwnership({ venues, venueId, setVenueId, loading, error }: ReturnType<typeof useVenueEventOwnership>) {
  if (loading) return <p role="status">Checking venue access…</p>;
  if (error) return <p role="alert">Unable to verify venue ownership: {error}</p>;
  const venuePortal = resolvePortalTarget(
    typeof window === 'undefined' ? '' : window.location.hostname,
    import.meta.env.VITE_PORTAL_TARGET
  ) === 'venue';
  if (!venues.length) return venuePortal ? <p role="alert">No active venue assignment is available.</p> : null;
  return <label>Event ownership
    <select value={venueId} onChange={(event) => setVenueId(event.target.value)}>
      {!venuePortal && <option value="">Independent Event</option>}
      {venues.map((venue) => <option key={venue.venue_id} value={venue.venue_id}>{venue.name}</option>)}
    </select>
    <small>Event ownership determines advertising and is independent of the physical location.</small>
  </label>;
}
