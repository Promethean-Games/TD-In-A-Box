import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  listVenuePortalEvents,
  listVenuePortalVenues,
  type VenuePortalEvent,
  type VenuePortalVenue
} from '@/lib/venuePortal';
import './VenuePortal.css';

function eventHref(event: VenuePortalEvent): string {
  return event.eventType === 'STANDALONE_MATCH' ? `/match/${encodeURIComponent(event.id)}` : `/tournament/${encodeURIComponent(event.id)}`;
}

export default function VenueEvents() {
  const [venues, setVenues] = useState<VenuePortalVenue[]>([]);
  const [venueId, setVenueId] = useState('');
  const [events, setEvents] = useState<VenuePortalEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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
    if (!venueId) {
      setEvents([]);
      return;
    }
    let active = true;
    setEvents([]);
    setLoading(true);
    setError('');
    void listVenuePortalEvents(venueId).then((items) => {
      if (active) setEvents(items);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Unable to load venue event history.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [venueId]);

  return (
    <main className="venue-portal">
      <header className="venue-portal__header">
        <div><p className="venue-portal__eyebrow">VENUE WORKSPACE</p><h1>Event History</h1></div>
        {venues.length > 1 && <label>Venue
          <select value={venueId} onChange={(event) => setVenueId(event.target.value)}>
            {venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}
          </select>
        </label>}
      </header>
      {error && <p className="venue-portal__notice" role="alert">{error}</p>}
      {loading ? <p role="status">Loading event history…</p> : events.length === 0 ? (
        <section className="venue-portal__empty"><h2>No assigned events</h2><p>Events created for this venue will appear here.</p></section>
      ) : (
        <section className="venue-portal__history">
          <div className="venue-portal__event-list">
            {events.map((event) => (
              <article key={event.id}>
                <div>
                  <strong>{event.name}</strong>
                  <span>{event.eventType === 'STANDALONE_MATCH' ? 'Standalone match' : 'Tournament'} · {event.status}</span>
                  <span>{event.eventDate ? new Date(event.eventDate).toLocaleString() : 'Date not set'}</span>
                </div>
                {event.canManage
                  ? <Link to={eventHref(event)}>Manage event</Link>
                  : <span className="venue-portal__readonly">Read only · managed by another manager</span>}
              </article>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
