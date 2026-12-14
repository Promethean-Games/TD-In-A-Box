import { FormEvent, useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

interface TdtvChatMessage {
  id: string;
  name: string;
  text: string;
  sentAt: number;
}

interface TdtvChatProps {
  tournamentId: string | null;
  isLive: boolean;
}

const MAX_MESSAGES = 100;
const MAX_MESSAGE_LENGTH = 300;
const MAX_NAME_LENGTH = 32;

function isChatMessage(value: unknown): value is TdtvChatMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<TdtvChatMessage>;
  return (
    typeof message.id === 'string' &&
    typeof message.name === 'string' &&
    typeof message.text === 'string' &&
    typeof message.sentAt === 'number' &&
    Number.isFinite(message.sentAt) &&
    message.id.length <= 100 &&
    message.name.trim().length > 0 &&
    message.name.length <= MAX_NAME_LENGTH &&
    message.text.length > 0 &&
    message.text.length <= MAX_MESSAGE_LENGTH
  );
}

export default function TdtvChat({ tournamentId, isLive }: TdtvChatProps) {
  const [name, setName] = useState('');
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<TdtvChatMessage[]>([]);
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'unavailable' | 'error'>('connecting');
  const channelRef = useRef<RealtimeChannel | null>(null);

  useEffect(() => {
    setMessages([]);
    setDraft('');
    if (!isLive || !tournamentId) {
      setConnection('unavailable');
      return;
    }
    if (!supabase || !isSupabaseConfigured) {
      setConnection('error');
      return;
    }

    let active = true;
    const channel = supabase.channel(`tdtv-comments-${tournamentId}`);
    channelRef.current = channel;
    channel
      .on('broadcast', { event: 'comment' }, ({ payload }) => {
        if (!active || !isChatMessage(payload)) return;
        setMessages((current) => [...current, payload].slice(-MAX_MESSAGES));
      })
      .subscribe((status) => {
        if (!active) return;
        setConnection(status === 'SUBSCRIBED' ? 'connected' : status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' ? 'error' : 'connecting');
      });

    return () => {
      active = false;
      if (channelRef.current === channel) channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [isLive, tournamentId]);

  const submitComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const channel = channelRef.current;
    const text = draft.trim().slice(0, MAX_MESSAGE_LENGTH);
    const displayName = name.trim().slice(0, MAX_NAME_LENGTH) || 'Viewer';
    if (!channel || connection !== 'connected' || !text || !tournamentId || !isLive) return;

    const message: TdtvChatMessage = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      name: displayName,
      text,
      sentAt: Date.now()
    };
    try {
      const result = await channel.send({
        type: 'broadcast',
        event: 'comment',
        payload: message
      });
      if (result !== 'ok') {
        setConnection('error');
        return;
      }
    } catch {
      setConnection('error');
      return;
    }
    setMessages((current) => [...current, message].slice(-MAX_MESSAGES));
    setDraft('');
  };

  const connectionLabel =
    connection === 'connected'
      ? 'Connected'
      : connection === 'connecting'
        ? 'Connecting…'
        : connection === 'error'
          ? 'Comments unavailable'
          : 'Comments open during live broadcasts';
  const visibleMessages = isLive ? messages : [];

  return (
    <section className="tdtv-chat" aria-label="Live broadcast comments">
      <div className="tdtv-chat__header">
        <div>
          <h2>Live comments</h2>
          <span>{connectionLabel}</span>
        </div>
        <span className="tdtv-chat__live-indicator" aria-hidden="true" />
      </div>
      <div className="tdtv-chat__messages" aria-live="polite" aria-relevant="additions">
        {visibleMessages.length > 0 ? visibleMessages.map((message) => (
          <article className="tdtv-chat__message" key={message.id}>
            <strong>{message.name}</strong>
            <p>{message.text}</p>
            <time dateTime={new Date(message.sentAt).toISOString()}>
              {new Date(message.sentAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </time>
          </article>
        )) : (
          <p className="tdtv-chat__empty">
            {isLive ? 'Start the conversation. Comments are only shared during this live tournament.' : 'Comments will be available when a tournament is live.'}
          </p>
        )}
      </div>
      <form className="tdtv-chat__form" onSubmit={(event) => void submitComment(event)}>
        <label className="tdtv-chat__name">
          <span className="sr-only">Display name</span>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value.slice(0, MAX_NAME_LENGTH))}
            placeholder="Your name"
            maxLength={MAX_NAME_LENGTH}
            disabled={!isLive || connection !== 'connected'}
          />
        </label>
        <label className="tdtv-chat__message-input">
          <span className="sr-only">Comment</span>
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value.slice(0, MAX_MESSAGE_LENGTH))}
            placeholder={isLive ? 'Write a comment…' : 'Chat is closed'}
            maxLength={MAX_MESSAGE_LENGTH}
            disabled={!isLive || connection !== 'connected'}
          />
        </label>
        <button type="submit" aria-label="Send comment" disabled={!isLive || connection !== 'connected' || !draft.trim()}>
          <Send size={18} />
        </button>
      </form>
    </section>
  );
}
