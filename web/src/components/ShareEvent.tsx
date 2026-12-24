import { useState } from 'react';
import { promotionalEventText, publicEventUrl, type PublicEvent } from '@/lib/publicEvent';
import { usePublicEvent } from '@/lib/usePublicEvent';
import './ShareEvent.css';

export function SharePublicEvent({ event }: { event: PublicEvent }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const run = async (action: () => Promise<void>, success: string) => {
    try { await action(); setMessage(success); }
    catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setMessage(error instanceof Error ? error.message : 'Sharing failed. Please try again.');
    }
  };
  return <div className="share-event">
    <button type="button" className="share-event-button" aria-expanded={open}
      onClick={() => setOpen((value) => !value)}>Share Event</button>
    {open && <div className="share-event-actions">
      <button type="button" onClick={() => void run(() => navigator.clipboard.writeText(publicEventUrl(event.id)), 'Link copied.')}>Copy Link</button>
      {typeof navigator !== 'undefined' && typeof navigator.share === 'function' &&
        <button type="button" onClick={() => void run(() => navigator.share({
          title: event.title, text: promotionalEventText(event).replace(`\n${publicEventUrl(event.id)}`, ''), url: publicEventUrl(event.id)
        }), 'Shared.')}>Native Share</button>}
      <button type="button" onClick={() => void run(() => navigator.clipboard.writeText(promotionalEventText(event)), 'Promotional text copied.')}>Copy promotional text</button>
    </div>}
    {message && <span role="status">{message}</span>}
  </div>;
}

export default function ShareEvent({ eventId }: { eventId: string }) {
  const { event, error } = usePublicEvent(eventId);
  if (error) return <span role="status">Sharing unavailable: {error}</span>;
  return event ? <SharePublicEvent event={event} /> : null;
}
