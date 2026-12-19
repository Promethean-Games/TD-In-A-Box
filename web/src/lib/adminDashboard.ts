import { supabase } from '@/lib/supabase';

export const ADMIN_PAGE_SIZE = 25;

export interface AdminPageResult<T> {
  rows: T[];
  total: number;
}

export interface AdminChannel {
  id: string;
  number: number;
  name: string;
  status: string;
  owner_type: string;
  owner_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminTournament {
  id: string;
  owner_id: string | null;
  director_email: string | null;
  name: string;
  format: string;
  status: string;
  table_count: number;
  is_template: boolean;
  venue_id: string | null;
  tournament_date: string | null;
  location: string | null;
  total_payout: number | null;
  created_at: string;
  updated_at: string;
  player_count: number;
}

export interface AdminTournamentParticipant {
  id: string;
  tournament_id: string;
  display_name: string;
  seed: number;
  wins: number;
  losses: number;
  eliminated: boolean;
  created_at: string;
  tournament_name: string;
}

export interface AdminSubscription {
  stripe_subscription_id: string;
  user_id: string;
  stripe_customer_id: string;
  stripe_price_id: string;
  tier: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  cancel_at: string | null;
  canceled_at: string | null;
  last_payment_failure_at: string | null;
  livemode: boolean;
  updated_at: string;
}

export interface AdminAuditEvent {
  id: number;
  occurred_at: string;
  request_id: string;
  actor_id: string | null;
  event_category: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  outcome: string;
  reason: string | null;
  previous_values: Record<string, unknown>;
  new_values: Record<string, unknown>;
}

type TournamentRow = Omit<AdminTournament, 'player_count' | 'director_email' | 'tournament_date' | 'location' | 'total_payout'> & {
  sync_snapshot: unknown;
};
interface PlayerCountRow {
  tournament_id: string;
}
interface DirectorEmailRow {
  id: string;
  email: string | null;
}
interface ParticipantRow extends Omit<AdminTournamentParticipant, 'tournament_name'> {
  tournaments: { name: string } | { name: string }[] | null;
}

export function getAdminTournamentSnapshotDetails(snapshot: unknown): Pick<AdminTournament, 'tournament_date' | 'location' | 'total_payout'> {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return { tournament_date: null, location: null, total_payout: null };
  }

  const record = snapshot as Record<string, unknown>;
  const tournamentDate = typeof record.date === 'string' && record.date.trim() ? record.date : null;
  const location = typeof record.location === 'string' && record.location.trim() ? record.location.trim() : null;
  const payouts = Array.isArray(record.payouts) ? record.payouts : null;
  const amounts = payouts?.map((payout) =>
    payout && typeof payout === 'object' && typeof (payout as Record<string, unknown>).amount === 'number'
      ? (payout as Record<string, number>).amount
      : Number.NaN
  );
  const totalPayout = amounts?.length && amounts.every((amount) => Number.isFinite(amount) && amount >= 0)
    ? Math.round(amounts.reduce((sum, amount) => sum + amount, 0) * 100) / 100
    : null;

  return { tournament_date: tournamentDate, location, total_payout: totalPayout };
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured for the administration portal.');
  return supabase;
}

function getPageRange(page: number): [number, number] {
  const safePage = Math.max(0, Math.floor(page));
  const first = safePage * ADMIN_PAGE_SIZE;
  return [first, first + ADMIN_PAGE_SIZE - 1];
}

export async function listAdminChannels(page = 0, search = '', status = ''): Promise<AdminPageResult<AdminChannel>> {
  const client = requireSupabase();
  const [from, to] = getPageRange(page);
  let query = client
    .from('channels')
    .select('id,number,name,status,owner_type,owner_id,created_at,updated_at', { count: 'exact' })
    .order('number', { ascending: true })
    .range(from, to);
  const term = search.trim();
  if (term) query = query.ilike('name', `%${term}%`);
  if (status) query = query.eq('status', status);
  const { data, error, count } = await query;
  if (error) throw new Error(`Unable to load platform channels: ${error.message}`);
  return { rows: (data ?? []) as AdminChannel[], total: count ?? 0 };
}

export async function listAdminTournaments(page = 0, search = '', status = ''): Promise<AdminPageResult<AdminTournament>> {
  const client = requireSupabase();
  const [from, to] = getPageRange(page);
  let query = client
    .from('tournaments')
    .select('id,owner_id,name,format,status,table_count,is_template,venue_id,created_at,updated_at,sync_snapshot', { count: 'exact' })
    .is('sync_deleted_at', null)
    .order('updated_at', { ascending: false })
    .range(from, to);
  const term = search.trim();
  if (term) query = query.ilike('name', `%${term}%`);
  if (status) query = query.eq('status', status);
  const { data, error, count } = await query;
  if (error) throw new Error(`Unable to load platform tournaments: ${error.message}`);

  const rows = (data ?? []) as TournamentRow[];
  const ids = rows.map((row) => row.id);
  const playerCounts = new Map<string, number>();
  const directorEmails = new Map<string, string>();
  if (ids.length > 0) {
    const { data: players, error: playerError } = await client
      .from('tournament_players')
      .select('tournament_id')
      .in('tournament_id', ids);
    if (playerError) throw new Error(`Unable to load tournament participant counts: ${playerError.message}`);
    (players ?? []).forEach((row) => {
      const { tournament_id: tournamentId } = row as PlayerCountRow;
      playerCounts.set(tournamentId, (playerCounts.get(tournamentId) ?? 0) + 1);
    });

    const ownerIds = Array.from(new Set(rows.map((row) => row.owner_id).filter((ownerId): ownerId is string => Boolean(ownerId))));
    if (ownerIds.length > 0) {
      const { data: directors, error: directorError } = await client
        .from('profiles')
        .select('id,email')
        .in('id', ownerIds);
      if (directorError) throw new Error(`Unable to load tournament director emails: ${directorError.message}`);
      (directors ?? []).forEach((row) => {
        const director = row as DirectorEmailRow;
        if (director.email) directorEmails.set(director.id, director.email);
      });
    }
  }
  return {
    rows: rows.map((row) => ({
      ...row,
      director_email: row.owner_id ? directorEmails.get(row.owner_id) ?? null : null,
      ...getAdminTournamentSnapshotDetails(row.sync_snapshot),
      player_count: playerCounts.get(row.id) ?? 0
    })),
    total: count ?? 0
  };
}

export async function listAdminTournamentCameraCounts(tournamentIds: string[]): Promise<Record<string, number>> {
  if (tournamentIds.length === 0) return {};
  const { data, error } = await requireSupabase().rpc('admin_tournament_camera_counts', {
    p_tournament_ids: tournamentIds
  });
  if (error) throw new Error(`Unable to load camera counts: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('Unable to load camera counts: invalid response.');
  const counts: Record<string, number> = Object.fromEntries(tournamentIds.map((id) => [id, 0]));
  for (const row of data) {
    if (!row || typeof row.tournament_id !== 'string' || typeof row.camera_count !== 'number' ||
      !Number.isSafeInteger(row.camera_count) || row.camera_count < 0 || !tournamentIds.includes(row.tournament_id)) {
      throw new Error('Unable to load camera counts: invalid response.');
    }
    counts[row.tournament_id] = row.camera_count;
  }
  return counts;
}

export async function listAdminParticipants(
  page = 0,
  search = '',
  tournamentId = ''
): Promise<AdminPageResult<AdminTournamentParticipant>> {
  const client = requireSupabase();
  const [from, to] = getPageRange(page);
  let query = client
    .from('tournament_players')
    .select('id,tournament_id,display_name,seed,wins,losses,eliminated,created_at,tournaments(name)', { count: 'exact' })
    .order('display_name', { ascending: true })
    .range(from, to);
  const term = search.trim();
  if (term) query = query.ilike('display_name', `%${term}%`);
  if (tournamentId) query = query.eq('tournament_id', tournamentId);
  const { data, error, count } = await query;
  if (error) throw new Error(`Unable to load tournament participants: ${error.message}`);
  const rows = (data ?? []) as ParticipantRow[];
  return {
    rows: rows.map((row) => {
      const tournament = Array.isArray(row.tournaments) ? row.tournaments[0] : row.tournaments;
      return {
        id: row.id,
        tournament_id: row.tournament_id,
        display_name: row.display_name,
        seed: row.seed,
        wins: row.wins,
        losses: row.losses,
        eliminated: row.eliminated,
        created_at: row.created_at,
        tournament_name: tournament?.name ?? 'Unknown tournament'
      };
    }),
    total: count ?? 0
  };
}

export async function listAdminSubscriptions(
  page = 0,
  status = '',
  tier = '',
  search = ''
): Promise<AdminPageResult<AdminSubscription>> {
  const client = requireSupabase();
  const [from, to] = getPageRange(page);
  let query = client
    .from('stripe_subscriptions')
    .select(
      'stripe_subscription_id,user_id,stripe_customer_id,stripe_price_id,tier,status,current_period_start,current_period_end,cancel_at_period_end,cancel_at,canceled_at,last_payment_failure_at,livemode,updated_at',
      { count: 'exact' }
    )
    .order('updated_at', { ascending: false })
    .range(from, to);
  if (status) query = query.eq('status', status);
  if (tier) query = query.eq('tier', tier);
  const term = search.trim();
  if (term) query = query.ilike('stripe_subscription_id', `%${term}%`);
  const { data, error, count } = await query;
  if (error) throw new Error(`Unable to load Stripe subscription records: ${error.message}`);
  return { rows: (data ?? []) as AdminSubscription[], total: count ?? 0 };
}

export async function countAdminTournamentsByStatus(status: string): Promise<number> {
  const { count, error } = await requireSupabase()
    .from('tournaments')
    .select('id', { count: 'exact', head: true })
    .is('sync_deleted_at', null)
    .eq('status', status);
  if (error) throw new Error(`Unable to count ${status.toLowerCase()} tournaments: ${error.message}`);
  return count ?? 0;
}

export async function countAdminSubscriptionsByStatus(statuses: string[]): Promise<number> {
  const { count, error } = await requireSupabase()
    .from('stripe_subscriptions')
    .select('stripe_subscription_id', { count: 'exact', head: true })
    .in('status', statuses);
  if (error) throw new Error(`Unable to count Stripe subscriptions: ${error.message}`);
  return count ?? 0;
}

export async function listAdminAuditEvents(
  page = 0,
  category = '',
  search = ''
): Promise<AdminPageResult<AdminAuditEvent>> {
  const client = requireSupabase();
  const [from, to] = getPageRange(page);
  let query = client
    .from('platform_admin_audit_events')
    .select(
      'id,occurred_at,request_id,actor_id,event_category,action,entity_type,entity_id,outcome,reason,previous_values,new_values',
      { count: 'exact' }
    )
    .order('occurred_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to);
  if (category) query = query.eq('event_category', category);
  const term = search.trim();
  if (term) query = query.ilike('action', `%${term}%`);
  const { data, error, count } = await query;
  if (error) throw new Error(`Unable to load the server audit trail: ${error.message}`);
  return { rows: (data ?? []) as AdminAuditEvent[], total: count ?? 0 };
}

export function exportAuditEventsCsv(rows: AdminAuditEvent[]): string {
  const columns: Array<keyof AdminAuditEvent> = [
    'occurred_at', 'request_id', 'actor_id', 'event_category', 'action', 'entity_type',
    'entity_id', 'outcome', 'reason', 'previous_values', 'new_values'
  ];
  const escape = (value: unknown) => {
    const raw = value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
    const text = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${text.replace(/"/g, '""')}"`;
  };
  return [
    columns.map(escape).join(','),
    ...rows.map((row) => columns.map((column) => escape(row[column])).join(','))
  ].join('\r\n');
}
