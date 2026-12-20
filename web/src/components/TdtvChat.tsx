import { FormEvent, useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  isTdtvChatMessage,
  loadTdtvChat,
  MAX_TDTV_CHAT_MESSAGE_LENGTH,
  MAX_TDTV_CHAT_MESSAGES,
  MAX_TDTV_CHAT_NAME_LENGTH,
  postTdtvChatMessage,
  subscribeToTdtvChat,
  type TdtvChatMessage
} from '@/lib/tdtvChat';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { getCurrentUser, initializeAuth, subscribeToAuthChanges, type AppUser } from '@/lib/auth';

interface TdtvChatProps {
  tournamentId: string | null;
  isLive: boolean;
}

export default function TdtvChat({ tournamentId, isLive }: TdtvChatProps) {
  const location = useLocation();
  const [currentUser, setCurrentUser] = useState<AppUser>(() => getCurrentUser());
  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState('');
  const [messages, setMessages] = useState<TdtvChatMessage[]>([]);
  const [chatEnded, setChatEnded] = useState(false);
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'unavailable' | 'error'>('connecting');
  const channelRef = useRef<RealtimeChannel | null>(null);
  const chatEndedRef = useRef(false);
  const generationRef = useRef(0);

  useEffect(() => {
    let active = true;
    let authChanged = false;
    const unsubscribe = subscribeToAuthChanges((user) => {
      authChanged = true;
      if (active) setCurrentUser(user);
    });
    void initializeAuth().then((user) => {
      if (active && !authChanged) setCurrentUser(user);
    }).catch((error: unknown) => {
      console.error('Unable to initialize comment sign-in.', error);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const generationState = generationRef;
    const generation = ++generationState.current;
    setMessages([]);
    setDraft('');
    setSendError('');
    setChatEnded(false);
    setConnection('connecting');
    chatEndedRef.current = false;
    if (!tournamentId || !isLive) {
      setConnection('unavailable');
      return;
    }
    if (!supabase || !isSupabaseConfigured) {
      setConnection('error');
      return;
    }

    let active = true;
    let hydrated = false;
    const addMessage = (message: TdtvChatMessage) => {
      if (!isTdtvChatMessage(message)) return;
      setMessages((current) => {
        const existing = current.findIndex((entry) => entry.id === message.id);
        const next = existing === -1
          ? [...current, message]
          : current.map((entry, index) => index === existing ? message : entry);
        return next.sort((left, right) => left.sentAt - right.sentAt).slice(-MAX_TDTV_CHAT_MESSAGES);
      });
    };
    const setEnded = () => {
      chatEndedRef.current = true;
      setChatEnded(true);
      setDraft('');
      setMessages([]);
    };
    const channel = subscribeToTdtvChat(
      tournamentId,
      (message) => {
        if (active && !chatEndedRef.current) addMessage(message);
      },
      () => {
        if (active) setEnded();
      },
      (status) => {
        if (!active) return;
        if (status === 'SUBSCRIBED') {
          setConnection('connected');
          if (hydrated) return;
          hydrated = true;
          void loadTdtvChat(tournamentId).then((chat) => {
            if (!active || chatEndedRef.current) return;
            if (chat.ended) {
              setEnded();
              return;
            }
            setMessages((current) => {
              const byId = new Map(current.map((message) => [message.id, message]));
              chat.messages.forEach((message) => byId.set(message.id, message));
              return Array.from(byId.values())
                .sort((left, right) => left.sentAt - right.sentAt)
                .slice(-MAX_TDTV_CHAT_MESSAGES);
            });
          }).catch(() => {
            if (active) setConnection('error');
          });
          return;
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setConnection('error');
        } else {
          setConnection('connecting');
        }
      }
    );
    if (!channel) {
      setConnection('error');
      return;
    }
    channelRef.current = channel;

    return () => {
      active = false;
      if (generationState.current === generation) generationState.current++;
      if (channelRef.current === channel) channelRef.current = null;
      if (supabase) void supabase.removeChannel(channel);
    };
  }, [tournamentId, isLive]);

  const submitComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim().slice(0, MAX_TDTV_CHAT_MESSAGE_LENGTH);
    if (currentUser.id === 'guest-user') return;
    const displayName = (currentUser.username || currentUser.name).trim().slice(0, MAX_TDTV_CHAT_NAME_LENGTH);
    if (!displayName) return;
    if (!channelRef.current || connection !== 'connected' || chatEndedRef.current || !text || !tournamentId || !isLive) return;

    setSendError('');
    const generation = generationRef.current;
    const id = globalThis.crypto?.randomUUID?.();
    if (!id) {
      setConnection('error');
      return;
    }
    try {
      const message = await postTdtvChatMessage(tournamentId, { id, name: displayName, text });
      if (generation === generationRef.current && !chatEndedRef.current) {
        setMessages((current) => {
          const next = current.some((entry) => entry.id === message.id) ? current : [...current, message];
          return next.sort((left, right) => left.sentAt - right.sentAt).slice(-MAX_TDTV_CHAT_MESSAGES);
        });
        setDraft('');
      }
    } catch (error) {
      if (generation !== generationRef.current) return;
      if (error instanceof Error && /closed|ended/i.test(error.message)) {
        chatEndedRef.current = true;
        setChatEnded(true);
        setDraft('');
        setMessages([]);
      }
      setSendError(error instanceof Error ? error.message : 'Unable to send your comment.');
      return;
    }
  };

  const connectionLabel =
    !isLive
      ? 'Comments are only available during live broadcasts'
      : chatEnded
        ? 'This tournament’s comments are closed'
        : connection === 'connected'
          ? 'Connected'
          : connection === 'connecting'
            ? 'Connecting…'
            : connection === 'error'
              ? 'Comments unavailable'
              : 'Comments are only available during live broadcasts';
  const chatIsOpen = isLive && !chatEnded;
  const isSignedIn = currentUser.id !== 'guest-user';
  const visibleMessages = chatIsOpen ? messages : [];

  return (
    <section className="tdtv-chat" aria-label="Live broadcast comments">
      <div className="tdtv-chat__header">
        <div>
          <h2>Tournament comments</h2>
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
            {chatEnded ? 'Comments are closed for this tournament.' : chatIsOpen ? 'Start the conversation.' : 'Comments are available during live broadcasts.'}
          </p>
        )}
      </div>
      {!isSignedIn ? (
        <div className="tdtv-chat__signin">
          <span>Sign in or create a profile to comment.</span>
          <Link to="/viewer-login" state={{ returnTo: location.pathname + location.search }} className="tdtv-chat__signin-link">
            Sign in / Create profile
          </Link>
        </div>
      ) : (
        <div>
          {sendError && <p className="tdtv-chat__error" role="alert">{sendError}</p>}
          <form className="tdtv-chat__form" onSubmit={(event) => void submitComment(event)}>
            <label className="tdtv-chat__message-input">
              <span className="sr-only">Comment</span>
              <input
                type="text"
                value={draft}
                onChange={(event) => setDraft(event.target.value.slice(0, MAX_TDTV_CHAT_MESSAGE_LENGTH))}
                placeholder={chatIsOpen ? 'Write a comment…' : 'Chat is closed'}
                maxLength={MAX_TDTV_CHAT_MESSAGE_LENGTH}
                disabled={!chatIsOpen || connection !== 'connected'}
              />
            </label>
            <button type="submit" aria-label="Send comment" disabled={!chatIsOpen || connection !== 'connected' || !draft.trim()}>
              <Send size={18} />
            </button>
          </form>
          <Link to="/viewer-login" state={{ returnTo: location.pathname + location.search }} className="tdtv-chat__account">
            Manage sign-in
          </Link>
        </div>
      )}
    </section>
  );
}
