import { useEffect, useState } from 'react';
import { getCurrentUser } from '@/lib/auth';
import { useTournamentStore } from '@/store/tournamentStore';
import { listVenuePortalVenues } from '@/lib/venuePortal';
import {
  PLACEMENTS, assignAdvertisingEvent, getAdvertisingSettings, saveBranding,
  savePlacement, uploadVenueAsset, validateHttpsUrl, venueAssetUrl,
  type AdvertisingVenue, type PlacementId, type VenueBranding, type VenuePlacement
} from '@/lib/venueAdvertising';
import './VenueAdvertising.css';

const emptyPlacement = (id: PlacementId): VenuePlacement => ({
  placement_id: id, desktop_path: null, mobile_path: null, destination_url: null, alt_text: '', enabled: false
});
const message = (error: unknown) => error instanceof Error ? error.message : 'The request failed.';

export default function VenueAdvertising() {
  const [venues, setVenues] = useState<AdvertisingVenue[]>([]);
  const [venueId, setVenueId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void listVenuePortalVenues().then((items) => {
      if (active) { setVenues(items.map((item) => ({ venue_id: item.id, name: item.name }))); setVenueId(items[0]?.id ?? ''); }
    }).catch((failure: unknown) => { if (active) setError(message(failure)); });
    return () => { active = false; };
  }, []);
  return <main className="venue-advertising">
    <h1>Branding &amp; Advertising</h1>
    <p>Manage website advertising for explicitly venue-managed events. Video overlays are configured separately.</p>
    {error && <p role="alert">{error}</p>}
    {!error && venues.length === 0 && <p>No eligible venues are available. An active Venue subscription and venue-manager access are required.</p>}
    {venues.length > 0 && <label>Venue <select value={venueId} onChange={(event) => setVenueId(event.target.value)}>
      {venues.map((venue) => <option key={venue.venue_id} value={venue.venue_id}>{venue.name}</option>)}
    </select></label>}
    {venueId && <VenueEditor key={venueId} venue={venues.find((venue) => venue.venue_id === venueId)!}
      readOnly={getCurrentUser().role === 'PLATFORM_ADMIN'} />}
  </main>;
}

function VenueEditor({ venue, readOnly }: { venue: AdvertisingVenue; readOnly: boolean }) {
  const tournaments = useTournamentStore((state) => state.tournaments);
  const [settings, setSettings] = useState<VenueBranding | null>(null);
  const [name, setName] = useState(venue.name);
  const [logo, setLogo] = useState<string | null>(null);
  const [website, setWebsite] = useState('');
  const [selectedEvent, setSelectedEvent] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void getAdvertisingSettings(venue.venue_id).then((result) => {
      if (!active) return;
      setSettings(result);
      setName(result.branding?.display_name ?? venue.name);
      setLogo(result.branding?.logo_path ?? null);
      setWebsite(result.branding?.website_url ?? '');
    }).catch((failure: unknown) => { if (active) setError(message(failure)); });
    return () => { active = false; };
  }, [venue]);
  const run = async (action: () => Promise<void>, success: string) => {
    setBusy(true); setError(''); setStatus('');
    try { await action(); setStatus(success); } catch (failure) { setError(message(failure)); } finally { setBusy(false); }
  };
  if (readOnly) {
    return <>
      {error && <p role="alert">{error}</p>}
      {settings && <>
        <section><h2>Venue identity</h2><p>{settings.branding?.display_name ?? venue.name}</p>
          <p>{settings.branding?.website_url ?? 'No website set.'}</p>
          {settings.branding?.logo_path && <img className="venue-advertising__logo"
            src={venueAssetUrl(settings.branding.logo_path) ?? undefined} alt="Venue logo" />}
        </section>
        <section><h2>Advertising placements</h2>
          {settings.placements.length ? settings.placements.map((placement) => <article key={placement.placement_id}>
            <h3>{placement.placement_id}</h3><p>{placement.enabled && !placement.admin_disabled ? 'Enabled' : 'Not active'}</p>
            {placement.desktop_path && <img src={venueAssetUrl(placement.desktop_path) ?? undefined}
              alt={`${placement.placement_id} desktop placement`} />}
            {placement.mobile_path && <img src={venueAssetUrl(placement.mobile_path) ?? undefined}
              alt={`${placement.placement_id} mobile placement`} />}
          </article>) : <p>No advertising placements are configured.</p>}
        </section>
      </>}
    </>;
  }
  const upload = (file: File | undefined, purpose: PlacementId | 'LOGO',
    variant: 'logo' | 'desktop' | 'mobile', callback: (path: string) => void) => {
    if (file) void run(async () => callback(await uploadVenueAsset(venue.venue_id, file, purpose, variant)), 'Image uploaded. Save changes to publish it.');
  };
  const changePlacement = (id: PlacementId, changes: Partial<VenuePlacement>) => setSettings((current) => current && ({
    ...current,
    placements: [...current.placements.filter((item) => item.placement_id !== id),
      { ...(current.placements.find((item) => item.placement_id === id) ?? emptyPlacement(id)), ...changes }]
  }));
  return <>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {settings && <>
      <section>
        <h2>Venue identity</h2>
        <label>Display name <input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} /></label>
        <label>Website URL <input value={website} onChange={(event) => setWebsite(event.target.value)} placeholder="https://" /></label>
        {logo && <img className="venue-advertising__logo" src={venueAssetUrl(logo) ?? undefined} alt="Venue logo preview" />}
        <label>Upload venue logo <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
          onChange={(event) => upload(event.target.files?.[0], 'LOGO', 'logo', setLogo)} /></label>
        <button type="button" disabled={busy || !logo} onClick={() => setLogo(null)}>Remove logo</button>{' '}
        <button type="button" disabled={busy} onClick={() => void run(async () => {
          if (website && !validateHttpsUrl(website)) throw new Error('Enter a valid HTTPS website URL.');
          await saveBranding(venue.venue_id, name, logo, website || null);
        }, 'Venue identity saved.')}>Save identity</button>
      </section>
      <section>
        <h2>Venue-managed events</h2>
        <p>Explicitly assign your synchronized event to this venue. A physical tournament location never grants venue ownership. Assignments cannot be silently transferred.</p>
        <label>Event <select value={selectedEvent} onChange={(event) => setSelectedEvent(event.target.value)}>
          <option value="">Select an event</option>
          {tournaments.map((tournament) => <option key={tournament.id} value={tournament.id}>{tournament.name}</option>)}
        </select></label>{' '}
        <button type="button" disabled={busy || !selectedEvent} onClick={() => void run(
          () => assignAdvertisingEvent(venue.venue_id, selectedEvent), 'Event assigned to this venue.'
        )}>Assign event</button>
      </section>
      {PLACEMENTS.map((definition) => {
        const placement = settings.placements.find((item) => item.placement_id === definition.id) ?? emptyPlacement(definition.id);
        const update = (changes: Partial<VenuePlacement>) => changePlacement(definition.id, changes);
        return <section key={definition.id}>
          <h2>{definition.id} · {definition.name}</h2>
          <p>Recommended: {definition.dimensions}. PNG, JPG or WebP; maximum 2 MB. Other inventory sizes are also accepted.</p>
          {placement.admin_disabled && <p role="status">This advertisement has been disabled by a platform administrator.</p>}
          <div className="venue-advertising__previews">
            {(['desktop_path', 'mobile_path'] as const).map((field) => <div key={field}>
              <strong>{field === 'desktop_path' ? 'Desktop' : 'Mobile'} preview</strong>
              {placement[field] && <img src={venueAssetUrl(placement[field]) ?? undefined} alt={`${definition.id} ${field === 'desktop_path' ? 'desktop' : 'mobile'} preview`} />}
              <label>Upload or replace <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
                onChange={(event) => upload(event.target.files?.[0], definition.id,
                  field === 'desktop_path' ? 'desktop' : 'mobile', (path) => update({ [field]: path }))} /></label>
              <button type="button" disabled={busy || !placement[field]} onClick={() => update({ [field]: null })}>Remove</button>
            </div>)}
          </div>
          <label>Destination URL <input value={placement.destination_url ?? ''} placeholder="https://"
            onChange={(event) => update({ destination_url: event.target.value })} /></label>
          <label>Image alt text <input value={placement.alt_text} maxLength={200}
            onChange={(event) => update({ alt_text: event.target.value })} /></label>
          <label><input type="checkbox" checked={Boolean(placement.enabled)}
            onChange={(event) => update({ enabled: event.target.checked })} /> Enabled</label>{' '}
          <button type="button" disabled={busy} onClick={() => void run(async () => {
            if (placement.destination_url && !validateHttpsUrl(placement.destination_url)) throw new Error('Enter a valid HTTPS destination URL.');
            await savePlacement(venue.venue_id, placement);
          }, `${definition.id} saved.`)}>Save placement</button>
        </section>;
      })}
    </>}
  </>;
}
