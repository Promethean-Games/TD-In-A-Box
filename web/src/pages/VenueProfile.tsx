import { useEffect, useState } from 'react';
import {
  listVenuePortalVenues,
  updateVenueProfile,
  type VenuePortalVenue,
  type VenueProfileChanges
} from '@/lib/venuePortal';
import './VenuePortal.css';

const emptyProfile: VenueProfileChanges = { name: '', contactEmail: '', region: '' };

export default function VenueProfile() {
  const [venues, setVenues] = useState<VenuePortalVenue[]>([]);
  const [venueId, setVenueId] = useState('');
  const [profile, setProfile] = useState<VenueProfileChanges>(emptyProfile);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    void listVenuePortalVenues().then((items) => {
      if (active) {
        setVenues(items);
        setVenueId(items[0]?.id ?? '');
      }
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Unable to load venue access.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const venue = venues.find((item) => item.id === venueId);
    if (!venue) return;
    setProfile({
      name: venue.name,
      contactEmail: venue.contactEmail ?? '',
      region: venue.region ?? ''
    });
  }, [venueId, venues]);

  const venue = venues.find((item) => item.id === venueId);
  const update = (field: keyof VenueProfileChanges, value: string) => {
    setProfile((current) => ({ ...current, [field]: value }));
    setMessage('');
  };
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!venue || !venue.canManage) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await updateVenueProfile(venue.id, profile);
      setVenues((items) => items.map((item) => item.id === venue.id
        ? { ...item, name: profile.name.trim(), contactEmail: profile.contactEmail.trim() || null, region: profile.region.trim() || null }
        : item));
      setMessage('Venue profile saved.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save venue profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="venue-portal">
      <header className="venue-portal__header">
        <div><p className="venue-portal__eyebrow">VENUE WORKSPACE</p><h1>Venue Profile</h1></div>
        {venues.length > 1 && <label>Venue
          <select value={venueId} onChange={(event) => setVenueId(event.target.value)}>
            {venues.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>}
      </header>
      {error && <p className="venue-portal__notice" role="alert">{error}</p>}
      {message && <p className="venue-portal__success" role="status">{message}</p>}
      {loading ? <p role="status">Loading venue profile…</p> : venue ? (
        <form className="venue-portal__profile" onSubmit={(event) => void save(event)}>
          <label>Venue name
            <input value={profile.name} maxLength={100} required readOnly={!venue.canManage}
              onChange={(event) => update('name', event.target.value)} />
          </label>
          <label>Contact email
            <input type="email" value={profile.contactEmail} maxLength={254} readOnly={!venue.canManage}
              onChange={(event) => update('contactEmail', event.target.value)} />
          </label>
          <label>Region
            <input value={profile.region} maxLength={100} readOnly={!venue.canManage}
              onChange={(event) => update('region', event.target.value)} />
          </label>
          <label>Venue slug
            <input value={venue.slug} readOnly aria-readonly="true" />
            <small>The venue slug is a stable identifier and cannot be changed here.</small>
          </label>
          <p>Account status: {venue.status}</p>
          {venue.canManage
            ? <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save venue profile'}</button>
            : <p>This profile is read-only for platform administrators in the Venue portal.</p>}
        </form>
      ) : !error ? (
        <section className="venue-portal__empty"><h2>No venue profile available</h2></section>
      ) : null}
    </main>
  );
}
