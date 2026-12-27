import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getCurrentUser } from '@/lib/auth';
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

export default function VenueDashboard() {
  const user = getCurrentUser();
  const isPlatformAdmin = user.role === 'PLATFORM_ADMIN';
  const [venues, setVenues] = useState<VenuePortalVenue[]>([]);
  const [venueId, setVenueId] = useState('');
  const [events, setEvents] = useState<VenuePortalEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [eventsLoading, setEventsLoading] = useState(false);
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
    setError('');
    setEventsLoading(true);
    void listVenuePortalEvents(venueId).then((items) => {
      if (active) setEvents(items);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Unable to load venue event history.');
    }).finally(() => {
      if (active) setEventsLoading(false);
    });
    return () => { active = false; };
  }, [venueId]);

  const venue = venues.find((item) => item.id === venueId);
  const activeEvents = events.filter((event) => event.status.toUpperCase() === 'ACTIVE').length;

  if (loading) return <main className="venue-portal"><p role="status">Loading venue workspace…</p></main>;

  return (
    <main className="venue-portal">
      <header className="venue-portal__header">
        <div>
          <p className="venue-portal__eyebrow">TIAB VENUE</p>
          <h1>Venue Manager Dashboard</h1>
          <p>Manage your venue profile, events, advertising and broadcasts.</p>
        </div>
        {venues.length > 1 && (
          <label>Venue
            <select value={venueId} onChange={(event) => setVenueId(event.target.value)}>
              {venues.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        )}
      </header>

      {error && <p className="venue-portal__notice" role="alert">{error}</p>}
      {!venues.length && !error && (
        <section className="venue-portal__empty">
          <h2>No venues are available</h2>
          <p>{isPlatformAdmin
            ? 'There are no venue records to review yet.'
            : 'Your account does not have an active Venue Manager assignment and Venue subscription.'}</p>
        </section>
      )}
      {venue && <>
        <section className="venue-portal__metrics" aria-label="Venue activity">
          <article><span>Venue</span><strong>{venue.name}</strong></article>
          <article><span>Assigned events</span><strong>{eventsLoading ? '…' : events.length}</strong></article>
          <article><span>Active events</span><strong>{eventsLoading ? '…' : activeEvents}</strong></article>
        </section>

        <section className="venue-portal__actions" aria-label="Venue management">
          <Link to="/venue/profile"><strong>Venue Profile</strong><span>Update contact and location details</span></Link>
          {!isPlatformAdmin && <Link to="/venue/advertising"><strong>Branding &amp; Advertising</strong><span>Manage venue branding and placements</span></Link>}
          <Link to="/venue/events"><strong>Event History</strong><span>Review events assigned to this venue</span></Link>
          {!isPlatformAdmin && <Link to="/tournament/new"><strong>Create Tournament</strong><span>Set up an event for your venue</span></Link>}
          {!isPlatformAdmin && <Link to="/match/new"><strong>Create Standalone Match</strong><span>Schedule or stream a head-to-head match</span></Link>}
          {!isPlatformAdmin && <Link to="/tournaments"><strong>Manage Tournaments &amp; Matches</strong><span>Edit events owned by your manager account</span></Link>}
          <Link to="/tv-guide"><strong>Broadcast Hub</strong><span>Open the existing broadcast and channel tools</span></Link>
        </section>

        <section className="venue-portal__history">
          <div className="venue-portal__section-heading">
            <h2>Recent venue events</h2>
            <Link to="/venue/events">View event history</Link>
          </div>
          {eventsLoading ? <p role="status">Loading events…</p> : events.length === 0 ? (
            <p>No events have been assigned to this venue yet.</p>
          ) : (
            <div className="venue-portal__event-list">
              {events.slice(0, 5).map((event) => (
                <article key={event.id}>
                  <div>
                    <strong>{event.name}</strong>
                    <span>{event.eventType === 'STANDALONE_MATCH' ? 'Standalone match' : 'Tournament'} · {event.status}</span>
                  </div>
                  {event.canManage
                    ? <Link to={eventHref(event)}>Manage</Link>
                    : <span className="venue-portal__readonly">Read only</span>}
                </article>
              ))}
            </div>
          )}
        </section>
      </>}
    </main>
  );
}
