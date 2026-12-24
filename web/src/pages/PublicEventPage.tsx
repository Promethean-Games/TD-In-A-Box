import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { SharePublicEvent } from '@/components/ShareEvent';
import { usePublicEvent } from '@/lib/usePublicEvent';
import { formatScheduledTime } from '@/lib/tdtvEventSchedule';
import { getPublicAssetPath } from '@/lib/appPaths';
import TdtvViewer from '@/pages/TdtvViewer';
import './PublicEventPage.css';

export function countdown(start: string, now: number): string {
  const remaining = Math.max(0, Math.ceil((Date.parse(start) - now) / 1000));
  if (!remaining) return 'Awaiting Broadcast';
  const days = Math.floor(remaining / 86400);
  const hours = Math.floor((remaining % 86400) / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;
  return `Starts in ${days ? `${days}d ` : ''}${hours}h ${minutes}m ${seconds}s`;
}

export default function PublicEventPage() {
  const { eventId } = useParams<{ eventId: string }>();
  const { event, loading, error } = usePublicEvent(eventId);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (loading) return <main className="public-event"><p role="status">Loading event...</p></main>;
  if (!event) return <main className="public-event">
    <h1>Event unavailable</h1><p>{error || 'This event is private, cancelled, or unavailable.'}</p>
    <a href="/#/tv-guide">Return to TDTV Guide</a>
  </main>;
  if (event.status === 'LIVE' && event.channelId) return <main className="public-event-live">
    <div className="public-event-live-header"><strong>{event.title}</strong><SharePublicEvent event={event} /></div>
    <TdtvViewer eventChannelId={event.channelId} />
  </main>;
  return <main className="public-event">
    <header className="public-event-header">
      <img src={getPublicAssetPath('images/tdtv-header-logo.png')} alt="TDTV" />
      <span>Live Billiards Tournaments</span>
    </header>
    <section className="public-event-card">
      <p className="public-event-badge">{event.eventType === 'STANDALONE_MATCH' ? 'MATCH' : 'TOURNAMENT'}</p>
      <h1>{event.title}</h1>
      <p className="public-event-status">{event.status === 'ENDED' ? 'Event concluded' : countdown(event.scheduledStart, now)}</p>
      {event.gameType && <p>{event.gameType}</p>}
      {event.players && <div className="public-event-players">
        {event.players.map((player, index) => <article key={index}>
          <strong>{player.name}</strong>
          {player.comment && <span>{player.comment}</span>}
          <span>Race to {player.raceTo}</span>
          {event.final && <span>Final score: {player.score}{event.winner === index ? ' · Winner' : ''}</span>}
        </article>)}
      </div>}
      <p>{formatScheduledTime(event.scheduledStart)}</p>
      <p>{[event.venue, event.location].filter(Boolean).join(' · ')}</p>
      <SharePublicEvent event={event} />
      <p><a href="/#/tv-guide">Return to TDTV Guide</a></p>
    </section>
  </main>;
}
