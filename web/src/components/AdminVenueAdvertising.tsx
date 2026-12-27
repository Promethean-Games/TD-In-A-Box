import { useEffect, useState } from 'react';
import { listAdminAdvertising, moderateAdvertising, venueAssetUrl, type AdvertisingVenue, type VenueBranding } from '@/lib/venueAdvertising';

export default function AdminVenueAdvertising() {
  const [venues, setVenues] = useState<Array<AdvertisingVenue & { settings: VenueBranding }>>([]);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void listAdminAdvertising().then((data) => { if (active) setVenues(data); })
      .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Unable to load venue advertising.'); });
    return () => { active = false; };
  }, [version]);
  return <section>
    <h2>Venue website advertising</h2>
    {error && <p role="alert">{error}</p>}
    {!error && venues.length === 0 && <p>No venue advertising configurations.</p>}
    {venues.map((venue) => <article key={venue.venue_id}>
      <h3>{venue.name}</h3>
      {venue.settings.branding && <p>Display name: {venue.settings.branding.display_name}
        {venue.settings.branding.website_url && <> · Website: {venue.settings.branding.website_url}</>}</p>}
      {venue.settings.branding?.logo_path && <img width="120" src={venueAssetUrl(venue.settings.branding.logo_path) ?? undefined} alt={`${venue.name} logo`} />}
      {venue.settings.placements.map((placement) => <div key={placement.placement_id}>
        <strong>{placement.placement_id}</strong> · {placement.enabled ? 'Enabled' : 'Disabled by manager'}
        {placement.admin_disabled && ' · Disabled by administrator'}
        <p>Destination: {placement.destination_url ?? 'Not set'} · Alt text: {placement.alt_text || 'Not set'}</p>
        {placement.desktop_path && <img style={{ display: 'block', maxWidth: '100%', maxHeight: 150 }}
          src={venueAssetUrl(placement.desktop_path) ?? undefined} alt={`Desktop preview: ${placement.alt_text}`} />}
        {placement.mobile_path && <img style={{ display: 'block', maxWidth: '100%', maxHeight: 150 }}
          src={venueAssetUrl(placement.mobile_path) ?? undefined} alt={`Mobile preview: ${placement.alt_text}`} />}
        <button type="button" onClick={() => {
          setError('');
          void moderateAdvertising(venue.venue_id, placement.placement_id, !placement.admin_disabled)
            .then(() => setVersion((value) => value + 1))
            .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Unable to update advertisement.'));
        }}>{placement.admin_disabled ? 'Restore advertisement' : 'Disable advertisement'}</button>
      </div>)}
    </article>)}
  </section>;
}
