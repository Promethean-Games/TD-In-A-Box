import { supabase } from './supabase';
import { TDTV_PUBLIC_ORIGIN } from './tdtvDomain';

export type RegistrationStatus = 'PENDING' | 'CONFIRMED' | 'WAITLISTED' | 'DECLINED' | 'WITHDRAWN' | 'REMOVED';
export type PaymentStatus = 'UNPAID' | 'PAID' | 'WAIVED';
export type PublicRegistrationState =
  'OPEN' | 'WAITLIST' | 'FULL' | 'CLOSED' | 'ADVANCE' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELED';

export interface TournamentCard {
  code: string;
  name: string;
  venueName: string | null;
  venueSlug: string | null;
  city: string | null;
  state: string | null;
  date: string | null;
  startAt: string | null;
  opensAt: string | null;
  entryFee: number | string | null;
  game: string | null;
  format: string | null;
  winnersRaceTo: number | string | null;
  losersRaceTo: number | string | null;
  registered: number;
  capacity: number;
  registrationState: PublicRegistrationState;
  directorName: string | null;
  directorSlug: string | null;
  rules: string | null;
  bracketAvailable: boolean;
  liveChannelId: string | null;
}

export interface BracketMatch {
  id: string;
  round: number;
  slot: number;
  stage: string | null;
  state: string;
  entrants: (string | null)[];
  winnerId: string | null;
  score: string | null;
  raceTo?: number | null;
}

export interface PublicBracket {
  players: { id: string; name: string }[];
  matches: BracketMatch[];
  tables: Record<string, string>;
}

export interface MyTournament {
  linkRequest: 'PENDING' | 'APPROVED' | 'DECLINED' | null;
  registration: { status: RegistrationStatus; paymentStatus: PaymentStatus; name: string; playerId: string } | null;
  match: {
    table: string | null; round: number; stage: string | null; state: string; score: string | null;
    race: string | null; opponent: string | null; acknowledged: boolean;
  } | null;
  record: { wins: number; losses: number } | null;
  finish: string | number | null;
  notifications: { id: number; title: string; body: string; createdAt: string }[];
}

export interface ParticipantProfile {
  firstName: string | null;
  lastName: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  avatarPath: string | null;
  saved: boolean;
}

export interface ParticipationHistory {
  favorites: { kind: 'venue' | 'director'; slug: string }[];
  tournaments: {
    code: string; name: string; date: string | null; state: string; registrationStatus: RegistrationStatus;
    finish: string | number | null; matches: { won: boolean; score: string | null; opponent: string | null }[];
  }[];
}

export interface TournamentListing {
  code: string;
  listed: boolean;
  registrationState: 'NOT_OPEN' | 'OPEN' | 'CLOSED';
  requiresApproval: boolean;
  waitlistEnabled: boolean;
  opensAt: string | null;
  startAt: string | null;
  rules: string | null;
  canceled: boolean;
  directorSlug: string | null;
  venueSlug: string | null;
}

export interface RosterEntry {
  playerId: string;
  name: string;
  status: RegistrationStatus | null;
  paymentStatus: PaymentStatus | null;
  linked: boolean;
  notifications: 'no_account' | 'declined' | 'enabled' | 'expired' | 'not_set_up';
  lastAlert: 'in_app_only' | 'dispatched' | 'queued' | 'failed' | 'obsolete' | null;
  acknowledged: boolean;
}

export interface RegistrationRoster {
  capacity: number;
  occupancy: number;
  entries: RosterEntry[];
  linkRequests: { id: string; claimedName: string; accountName: string | null; email: string | null }[];
}

export async function registrationRpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Tournament registration is unavailable.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const joinPath = (code: string) => `/join/${code}`;
export const publicUrl = (path: string) => `${TDTV_PUBLIC_ORIGIN.replace(/\/$/, '')}${path}`;

export function safeReturnPath(value: unknown): string | null {
  return typeof value === 'string' && /^\/(?![/\\])[A-Za-z0-9/_?=&%.-]*$/.test(value) ? value : null;
}

export function signInPath(returnTo: string, register = false): string {
  return `/viewer-login?${register ? 'mode=register&' : ''}returnTo=${encodeURIComponent(returnTo)}`;
}

export const REGISTRATION_STATE_LABELS: Record<PublicRegistrationState, string> = {
  OPEN: 'Registration open',
  WAITLIST: 'Full — waitlist available',
  FULL: 'Tournament full',
  CLOSED: 'Registration closed',
  ADVANCE: 'Registration opens soon',
  IN_PROGRESS: 'Tournament in progress',
  COMPLETED: 'Tournament completed',
  CANCELED: 'Tournament canceled'
};

export function canJoin(state: PublicRegistrationState): boolean {
  return state === 'OPEN' || state === 'WAITLIST';
}

export function formatWhen(card: Pick<TournamentCard, 'startAt' | 'date'>): string {
  const value = card.startAt ?? card.date;
  if (!value) return 'To be announced';
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return 'To be announced';
  return card.startAt
    ? when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : when.toLocaleDateString([], { dateStyle: 'medium' });
}
