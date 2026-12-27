import { supabase } from '@/lib/supabase';

export interface VenuePortalVenue {
  id: string;
  name: string;
  slug: string;
  contactEmail: string | null;
  region: string | null;
  status: string;
  canManage: boolean;
}

export interface VenuePortalEvent {
  id: string;
  name: string;
  eventType: string;
  status: string;
  eventDate: string | null;
  updatedAt: string | null;
  canManage: boolean;
}

export interface VenueProfileChanges {
  name: string;
  contactEmail: string;
  region: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function client() {
  if (!supabase) throw new Error('Supabase is required for the Venue portal.');
  return supabase;
}

async function rpc(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client().rpc(name, args);
  if (error) throw new Error(`Unable to ${name.replace(/_/g, ' ')}: ${error.message}`);
  return data;
}

function readVenue(value: unknown): VenuePortalVenue {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' ||
    typeof value.slug !== 'string' || typeof value.status !== 'string' || typeof value.can_manage !== 'boolean' ||
    !(value.contact_email === null || typeof value.contact_email === 'string') ||
    !(value.region === null || typeof value.region === 'string')) {
    throw new Error('The Venue portal returned an invalid venue.');
  }
  return {
    id: value.id,
    name: value.name,
    slug: value.slug,
    contactEmail: value.contact_email,
    region: value.region,
    status: value.status,
    canManage: value.can_manage
  };
}

function readEvent(value: unknown): VenuePortalEvent {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' ||
    typeof value.event_type !== 'string' || typeof value.status !== 'string' ||
    typeof value.can_manage !== 'boolean' ||
    !(value.event_date === null || typeof value.event_date === 'string') ||
    !(value.updated_at === null || typeof value.updated_at === 'string')) {
    throw new Error('The Venue event history returned an invalid event.');
  }
  return {
    id: value.id,
    name: value.name,
    eventType: value.event_type,
    status: value.status,
    eventDate: value.event_date,
    updatedAt: value.updated_at,
    canManage: value.can_manage
  };
}

export async function listVenuePortalVenues(): Promise<VenuePortalVenue[]> {
  const data = await rpc('list_venue_portal_venues');
  if (!Array.isArray(data)) throw new Error('The Venue portal returned an invalid venue list.');
  return data.map(readVenue);
}

export async function listVenuePortalEvents(venueId: string): Promise<VenuePortalEvent[]> {
  const data = await rpc('list_venue_portal_events', { p_venue_id: venueId });
  if (!Array.isArray(data)) throw new Error('The Venue event history returned an invalid event list.');
  return data.map(readEvent);
}

export async function updateVenueProfile(venueId: string, profile: VenueProfileChanges): Promise<void> {
  await rpc('update_venue_portal_profile', {
    p_venue_id: venueId,
    p_name: profile.name,
    p_contact_email: profile.contactEmail || null,
    p_region: profile.region || null
  });
}
