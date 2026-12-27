import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowDownToLine, CheckCircle2,
  ChevronDown, ChevronLeft, ChevronRight, HelpCircle, CreditCard, Database,
  Eye, LayoutDashboard, LogOut, Megaphone, Menu, Radio, RefreshCw, Search,
  Settings, ShieldAlert, ShieldCheck, ScrollText, Trophy, Users, X
} from 'lucide-react';
import { getCurrentUser, signOutCurrentUser } from '@/lib/auth';
import {
  ADMIN_PAGE_SIZE, exportAuditEventsCsv, listAdminAuditEvents, listAdminChannels,
  countAdminSubscriptionsByStatus, countAdminTournamentsByStatus,
  listAdminParticipants, listAdminSubscriptions, listAdminTournaments, listAdminTournamentCameraCounts,
  type AdminAuditEvent, type AdminChannel, type AdminSubscription,
  type AdminTournament, type AdminTournamentParticipant
} from '@/lib/adminDashboard';
import {
  listModeratedBroadcasts, listModerationAudit, moderateBroadcast,
  type ModeratedBroadcast, type ModerationAction, type ModerationAuditEntry
} from '@/lib/broadcastModeration';
import {
  getTdtvBroadcastDirectory, refreshTdtvBroadcastDirectory, subscribeToTdtvBroadcastDirectoryRefresh,
  type TdtvBroadcastDirectoryEntry
} from '@/lib/broadcastDirectory';
import { isSupabaseConfigured } from '@/lib/supabase';
import { listAdminViewers, type AdminViewer } from '@/lib/viewerPresence';
import ConversionAnalytics from '@/components/ConversionAnalytics';
import AdminDirectors from '@/components/AdminDirectors';
import AdminVisitors from '@/components/AdminVisitors';
import AdminVenueDirectories from '@/components/AdminVenueDirectories';
import AdminBroadcastChannels from '@/components/AdminBroadcastChannels';
import AdminRevenue from '@/components/AdminRevenue';
import PlatformBroadcastOverlays from '@/components/PlatformBroadcastOverlays';
import AdminVenueAdvertising from '@/components/AdminVenueAdvertising';
import AdminLobby from '@/components/AdminLobby';
import { useTournamentStore } from '@/store/tournamentStore';
import { getPublicAssetPath } from '@/lib/appPaths';
import './AdminConsole.css';

type AdminPage =
  | 'overview' | 'directors' | 'visitors' | 'venues' | 'venue-managers' | 'channels' | 'tournaments' | 'players'
  | 'revenue' | 'subscriptions' | 'advertisements'
  | 'moderation' | 'audit-logs' | 'settings';
type ModerationReason =
  | 'Terms of Service violation'
  | 'Inappropriate content'
  | 'Copyright complaint'
  | 'Unauthorized broadcast'
  | 'Technical malfunction'
  | 'Other';

const pageGroups: Array<{ label: string; pages: Array<{ id: AdminPage; label: string; icon: typeof LayoutDashboard }> }> = [
  {
    label: 'Operations',
    pages: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'directors', label: 'Directors', icon: Users },
      { id: 'visitors', label: 'Visitors', icon: Users },
      { id: 'venues', label: 'Venues', icon: Users },
      { id: 'venue-managers', label: 'Venue Managers', icon: Users },
      { id: 'channels', label: 'Channels', icon: Radio },
      { id: 'tournaments', label: 'Tournaments', icon: Trophy },
      { id: 'players', label: 'Player Directory', icon: Users }
    ]
  },
  {
    label: 'Business',
    pages: [
      { id: 'revenue', label: 'Revenue', icon: Activity },
      { id: 'subscriptions', label: 'Subscriptions', icon: CreditCard },
      { id: 'advertisements', label: 'Broadcast Overlays', icon: Megaphone }
    ]
  },
  {
    label: 'Administration',
    pages: [
      { id: 'moderation', label: 'Moderation', icon: ShieldAlert },
      { id: 'audit-logs', label: 'Audit Logs', icon: ScrollText },
      { id: 'settings', label: 'Platform Settings', icon: Settings }
    ]
  }
];

const pageTitles: Record<AdminPage, { title: string; subtitle: string }> = {
  overview: { title: 'Platform overview', subtitle: 'Live Billiards Tournaments' },
  directors: { title: 'Directors', subtitle: 'Invite and manage director accounts.' },
  visitors: { title: 'Visitors', subtitle: 'Registered viewer accounts.' },
  venues: { title: 'Venues', subtitle: 'Read-only shared venue records.' },
  'venue-managers': { title: 'Venue Managers', subtitle: 'Read-only venue administrator accounts.' },
  channels: { title: 'Channels', subtitle: 'Inspect TDTV broadcasts and shared channel records.' },
  tournaments: { title: 'Tournaments', subtitle: 'Global tournament records and progression status.' },
  players: { title: 'Player Directory', subtitle: 'Tournament participant records; these are not verified global identities.' },
  revenue: { title: 'Revenue', subtitle: 'Verified collections and recurring revenue reporting.' },
  subscriptions: { title: 'Subscriptions', subtitle: 'Stripe subscription state and entitlement synchronization.' },
  advertisements: { title: 'Broadcast Overlays', subtitle: 'Manage the transparent logos displayed across every broadcast.' },
  moderation: { title: 'Moderation', subtitle: 'Broadcast restrictions and server-recorded moderation history.' },
  'audit-logs': { title: 'Audit Logs', subtitle: 'Append-only administrative events recorded by trusted backend operations.' },
  settings: { title: 'Platform Settings', subtitle: 'Current service configuration and settings that have an implemented effect.' }
};

const moderationReasons: ModerationReason[] = [
  'Terms of Service violation',
  'Inappropriate content',
  'Copyright complaint',
  'Unauthorized broadcast',
  'Technical malfunction',
  'Other'
];

const tournamentOptionalColumns = [
  { id: 'directorId', label: 'Director ID' },
  { id: 'date', label: 'Date' },
  { id: 'day', label: 'Day' },
  { id: 'time', label: 'Time' },
  { id: 'directorEmail', label: 'Director email' },
  { id: 'location', label: 'Location' },
  { id: 'totalPayout', label: 'Total payout' }
] as const;
type TournamentOptionalColumn = typeof tournamentOptionalColumns[number]['id'];

function isAdminPage(value: string): value is AdminPage {
  return pageGroups.some((group) => group.pages.some((page) => page.id === value));
}

function getPage(pathname: string): AdminPage {
  const section = pathname.split('/').filter(Boolean)[1] ?? 'overview';
  return isAdminPage(section) ? section : 'overview';
}

function displayDate(value: string | null | undefined): string {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Unavailable'
    : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

function displayTournamentDatePart(value: string | null, part: 'date' | 'day' | 'time'): string {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  const options: Record<typeof part, Intl.DateTimeFormatOptions> = {
    date: { month: 'short', day: 'numeric', year: 'numeric' },
    day: { weekday: 'long' },
    time: { hour: 'numeric', minute: '2-digit' }
  };
  return date.toLocaleString([], options[part]);
}

function prettyStatus(value: string): string {
  return value.replace(/_/g, ' ');
}

function relativeTime(value: string): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Time unavailable';
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.floor(hours / 24)} day ago`;
}

async function attempt<T>(request: Promise<T>): Promise<{ value: T } | { error: unknown }> {
  try {
    return { value: await request };
  } catch (error) {
    return { error };
  }
}

function StatusBadge({ status }: { status: string }) {
  const value = status.toLowerCase();
  const tone = ['live', 'active', 'completed', 'success', 'ended'].includes(value)
    ? 'success'
    : ['scheduled', 'ready', 'standby', 'trialing', 'past_due'].includes(value)
      ? 'warning'
      : ['suspended', 'terminated', 'canceled', 'cancelled', 'failure', 'failed'].includes(value)
        ? 'danger'
        : 'neutral';
  return <span className={`admin-status admin-status--${tone}`}>{prettyStatus(status)}</span>;
}

function EmptyState({ title, children }: { title: string; children: string }) {
  return (
    <div className="admin-empty" role="status">
      <HelpCircle size={22} aria-hidden="true" />
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}

function Pagination({
  page, total, onChange
}: { page: number; total: number; onChange: (page: number) => void }) {
  const pageCount = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE));
  return (
    <div className="admin-pagination">
      <span>{total ? `${page * ADMIN_PAGE_SIZE + 1}–${Math.min((page + 1) * ADMIN_PAGE_SIZE, total)} of ${total}` : 'No records'}</span>
      <div>
        <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => onChange(page - 1)}>
          <ChevronLeft size={17} />
        </button>
        <span>Page {page + 1} of {pageCount}</span>
        <button type="button" aria-label="Next page" disabled={page + 1 >= pageCount} onClick={() => onChange(page + 1)}>
          <ChevronRight size={17} />
        </button>
      </div>
    </div>
  );
}

export function TournamentTable({ tournaments, visibleColumns, cameraCounts }: {
  tournaments: AdminTournament[];
  visibleColumns: Record<TournamentOptionalColumn, boolean>;
  cameraCounts: Record<string, number> | null;
}) {
  return (
    <div className="admin-table-scroll">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Tournament</th>
            {tournamentOptionalColumns.map((column) => visibleColumns[column.id] && <th key={column.id}>{column.label}</th>)}
            <th>Venue ID</th><th>Format</th><th>Players</th><th>Cameras</th><th>Status</th><th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {tournaments.map((tournament) => (
            <tr key={tournament.id}>
              <td><strong>{tournament.name}</strong><small>{tournament.id}</small></td>
              {visibleColumns.directorId && <td>{tournament.owner_id ?? 'Unavailable'}</td>}
              {visibleColumns.date && <td>{displayTournamentDatePart(tournament.tournament_date, 'date')}</td>}
              {visibleColumns.day && <td>{displayTournamentDatePart(tournament.tournament_date, 'day')}</td>}
              {visibleColumns.time && <td>{displayTournamentDatePart(tournament.tournament_date, 'time')}</td>}
              {visibleColumns.directorEmail && <td>{tournament.director_email ?? 'Unavailable'}</td>}
              {visibleColumns.location && <td>{tournament.location ?? 'Unavailable'}</td>}
              {visibleColumns.totalPayout && (
                <td>
                  {tournament.total_payout === null
                    ? 'Unavailable'
                    : new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(tournament.total_payout)}
                </td>
              )}
              <td>{tournament.venue_id ?? 'Unassigned'}</td>
              <td>{prettyStatus(tournament.format)}</td>
              <td>{tournament.player_count}</td>
              <td>{cameraCounts?.[tournament.id] ?? 'Unavailable'}</td>
              <td><StatusBadge status={tournament.status} /></td>
              <td>{displayDate(tournament.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AdminViewerSection({ viewers, error }: { viewers: AdminViewer[] | null; error: string }) {
  return (
    <section className="admin-card">
      <div className="admin-card__heading">
        <div><h2>Current viewers</h2><p>Active playback sessions, including guests; a person with multiple tabs is counted more than once. Updated every 20 seconds.</p></div>
        <strong>{viewers === null ? 'Unavailable' : `${viewers.length} total`}</strong>
      </div>
      {error ? <p role="alert">{error}</p> : viewers === null ? (
        <p>Loading viewer presence…</p>
      ) : viewers.some((viewer) => viewer.user_id) ? (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead><tr><th>Signed-in viewer</th><th>Email</th><th>Broadcast</th></tr></thead>
            <tbody>
              {viewers.filter((viewer) => viewer.user_id).map((viewer, index) => (
                <tr key={`${viewer.broadcast_id}-${viewer.user_id}-${index}`}>
                  <td>{viewer.display_name}</td><td>{viewer.email || 'Unavailable'}</td>
                  <td>Channel {viewer.channel_number} · {viewer.title}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>No signed-in viewers currently watching.</p>}
    </section>
  );
}

export default function AdminConsole() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentUser = getCurrentUser();
  const tournamentsInBrowser = useTournamentStore((state) => state.tournaments);
  const page = getPage(location.pathname);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [tablePage, setTablePage] = useState(0);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [auditCategoryFilter, setAuditCategoryFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [partialErrors, setPartialErrors] = useState<string[]>([]);
  const [channels, setChannels] = useState<AdminChannel[]>([]);
  const [channelTotal, setChannelTotal] = useState(0);
  const [tournaments, setTournaments] = useState<AdminTournament[]>([]);
  const [cameraCounts, setCameraCounts] = useState<Record<string, number> | null>(null);
  const [cameraCountsError, setCameraCountsError] = useState('');
  const [visibleTournamentColumns, setVisibleTournamentColumns] = useState<Record<TournamentOptionalColumn, boolean>>({
    directorId: true,
    date: true,
    day: true,
    time: true,
    directorEmail: true,
    location: true,
    totalPayout: true
  });
  const [tournamentTotal, setTournamentTotal] = useState(0);
  const [participants, setParticipants] = useState<AdminTournamentParticipant[]>([]);
  const [participantTotal, setParticipantTotal] = useState(0);
  const [participantTournaments, setParticipantTournaments] = useState<AdminTournament[]>([]);
  const [participantTournamentFilter, setParticipantTournamentFilter] = useState('');
  const [participantMode, setParticipantMode] = useState<'all' | 'tournament'>('all');
  const [subscriptions, setSubscriptions] = useState<AdminSubscription[]>([]);
  const [subscriptionTotal, setSubscriptionTotal] = useState(0);
  const [auditEvents, setAuditEvents] = useState<AdminAuditEvent[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [broadcasts, setBroadcasts] = useState<TdtvBroadcastDirectoryEntry[]>(getTdtvBroadcastDirectory);
  const [broadcastDirectoryLoaded, setBroadcastDirectoryLoaded] = useState(false);
  const [broadcastDirectoryError, setBroadcastDirectoryError] = useState('');
  const [viewers, setViewers] = useState<AdminViewer[] | null>(null);
  const [viewersError, setViewersError] = useState('');
  const [activeTournamentCount, setActiveTournamentCount] = useState<number | null>(null);
  const [activeSubscriptionCount, setActiveSubscriptionCount] = useState<number | null>(null);
  const [moderatedBroadcasts, setModeratedBroadcasts] = useState<ModeratedBroadcast[]>([]);
  const [moderationHistory, setModerationHistory] = useState<ModerationAuditEntry[]>([]);
  const [moderationDialog, setModerationDialog] = useState<{
    broadcast: ModeratedBroadcast;
    action: ModerationAction;
  } | null>(null);
  const [moderationReason, setModerationReason] = useState<ModerationReason>(moderationReasons[0]);
  const [moderationNotes, setModerationNotes] = useState('');
  const [moderationBusy, setModerationBusy] = useState(false);
  const [selectedAudit, setSelectedAudit] = useState<AdminAuditEvent | null>(null);
  const [signOutError, setSignOutError] = useState('');

  useEffect(() => {
    setTablePage(0);
    setSearch('');
    setDebouncedSearch('');
    setStatusFilter('');
    setTierFilter('');
    setAuditCategoryFilter('');
    setError('');
  }, [page]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setTablePage(0);
  }, [debouncedSearch, statusFilter, tierFilter, auditCategoryFilter]);

  useEffect(() => {
    if (location.pathname === '/admin' || location.pathname === '/admin/') {
      navigate('/admin/overview', { replace: true });
    } else if (location.pathname === '/admin/lobby' || location.pathname === '/admin/lobby/') {
      navigate('/admin/channels?lobby=1', { replace: true });
    } else if (location.pathname.startsWith('/admin/') && !isAdminPage(location.pathname.split('/')[2] ?? '')) {
      navigate('/admin/overview', { replace: true });
    }
  }, [location.pathname, navigate]);

  useEffect(() => {
    let active = true;
    const syncBroadcasts = () => {
      if (active) setBroadcasts(getTdtvBroadcastDirectory());
    };
    window.addEventListener('tdiab:tdtv-directory-changed', syncBroadcasts);
    const unsubscribeRefresh = subscribeToTdtvBroadcastDirectoryRefresh(() => {
      if (active) {
        setBroadcastDirectoryLoaded(true);
        setBroadcastDirectoryError('');
      }
    });
    setBroadcastDirectoryError('');
    void refreshTdtvBroadcastDirectory()
      .then(() => {
        syncBroadcasts();
        if (active) setBroadcastDirectoryLoaded(isSupabaseConfigured);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setBroadcastDirectoryLoaded(false);
          setBroadcastDirectoryError(loadError instanceof Error ? loadError.message : 'Unable to load broadcast directory.');
        }
      });
    return () => {
      active = false;
      window.removeEventListener('tdiab:tdtv-directory-changed', syncBroadcasts);
      unsubscribeRefresh();
    };
  }, [page, refreshKey]);

  useEffect(() => {
    if (page !== 'overview') return;
    let active = true;
    let pending = false;
    const refreshViewers = async () => {
      if (pending) return;
      pending = true;
      try {
        const result = await listAdminViewers();
        if (active) {
          setViewers(result);
          setViewersError('');
        }
      } catch (loadError) {
        if (active) {
          setViewers(null);
          setViewersError(loadError instanceof Error ? loadError.message : 'Unable to load current viewers.');
        }
      } finally {
        pending = false;
      }
    };
    void refreshViewers();
    const timer = window.setInterval(() => { void refreshViewers(); }, 20_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [page, refreshKey]);

  useEffect(() => {
    let active = true;
    setError('');
    setPartialErrors([]);
    if (page === 'advertisements' || page === 'settings' || page === 'directors' || page === 'visitors' || page === 'revenue') {
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);

    const load = async () => {
      try {
        if (page === 'overview') {
          const [channelResult, tournamentResult, auditResult, activeTournamentResult, activeSubscriptionResult, moderationResult] = await Promise.all([
            attempt(listAdminChannels(0)),
            attempt(listAdminTournaments(0)),
            attempt(listAdminAuditEvents(0)),
            attempt(countAdminTournamentsByStatus('ACTIVE')),
            attempt(countAdminSubscriptionsByStatus(['active', 'trialing'])),
            attempt(listModeratedBroadcasts())
          ]);
          if (!active) return;
          const errors: string[] = [];
          if ('value' in channelResult) setChannelTotal(channelResult.value.total);
          else errors.push(`Channel records: ${channelResult.error instanceof Error ? channelResult.error.message : 'unavailable'}`);
          if ('value' in tournamentResult) {
            setTournaments(tournamentResult.value.rows);
            setTournamentTotal(tournamentResult.value.total);
          } else errors.push(`Tournament records: ${tournamentResult.error instanceof Error ? tournamentResult.error.message : 'unavailable'}`);
          if ('value' in auditResult) {
            setAuditEvents(auditResult.value.rows);
            setAuditTotal(auditResult.value.total);
          } else errors.push(`Recent activity: ${auditResult.error instanceof Error ? auditResult.error.message : 'unavailable'}`);
          if ('value' in activeTournamentResult) setActiveTournamentCount(activeTournamentResult.value);
          else errors.push(`Active tournament count: ${activeTournamentResult.error instanceof Error ? activeTournamentResult.error.message : 'unavailable'}`);
          if ('value' in activeSubscriptionResult) setActiveSubscriptionCount(activeSubscriptionResult.value);
          else errors.push(`Active subscription count: ${activeSubscriptionResult.error instanceof Error ? activeSubscriptionResult.error.message : 'unavailable'}`);
          if ('value' in moderationResult) setModeratedBroadcasts(moderationResult.value);
          else errors.push(`Moderation controls: ${moderationResult.error instanceof Error ? moderationResult.error.message : 'unavailable'}`);
          setPartialErrors(errors);
          setBroadcasts(getTdtvBroadcastDirectory());
        } else if (page === 'channels') {
          const result = await listAdminChannels(tablePage, debouncedSearch, statusFilter);
          if (active) {
            setChannels(result.rows);
            setChannelTotal(result.total);
          }
        } else if (page === 'tournaments') {
          const result = await listAdminTournaments(tablePage, debouncedSearch, statusFilter);
          if (active) {
            setTournaments(result.rows);
            setTournamentTotal(result.total);
          }
        } else if (page === 'players') {
          const [playerResult, tournamentResult] = await Promise.all([
            listAdminParticipants(tablePage, debouncedSearch, participantMode === 'tournament' ? participantTournamentFilter : ''),
            listAdminTournaments(0)
          ]);
          if (active) {
            setParticipants(playerResult.rows);
            setParticipantTotal(playerResult.total);
            setParticipantTournaments(tournamentResult.rows);
          }
        } else if (page === 'subscriptions') {
          const [result, activeCount] = await Promise.all([
            listAdminSubscriptions(tablePage, statusFilter, tierFilter, debouncedSearch),
            countAdminSubscriptionsByStatus(['active', 'trialing'])
          ]);
          if (active) {
            setSubscriptions(result.rows);
            setSubscriptionTotal(result.total);
            setActiveSubscriptionCount(activeCount);
          }
        } else if (page === 'audit-logs') {
          const result = await listAdminAuditEvents(tablePage, auditCategoryFilter, debouncedSearch);
          if (active) {
            setAuditEvents(result.rows);
            setAuditTotal(result.total);
          }
        } else if (page === 'moderation') {
          const [activeBroadcasts, history] = await Promise.all([
            listModeratedBroadcasts(),
            listModerationAudit()
          ]);
          if (active) {
            setModeratedBroadcasts(activeBroadcasts);
            setModerationHistory(history);
          }
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load platform data.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [page, tablePage, debouncedSearch, statusFilter, tierFilter, auditCategoryFilter, participantMode, participantTournamentFilter, refreshKey]);

  useEffect(() => {
    if (page !== 'tournaments') return;
    let active = true;
    let pending = false;
    setCameraCounts(null);
    setCameraCountsError('');
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const counts = await listAdminTournamentCameraCounts(tournaments.map((tournament) => tournament.id));
        if (active) {
          setCameraCounts(counts);
          setCameraCountsError('');
        }
      } catch (loadError) {
        if (active) {
          setCameraCounts(null);
          setCameraCountsError(loadError instanceof Error ? loadError.message : 'Unable to load camera counts.');
        }
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 20_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [page, tournaments]);

  const liveBroadcasts = useMemo(
    () => broadcasts.filter((broadcast) => broadcast.status === 'LIVE'),
    [broadcasts]
  );
  const pastDueSubscriptionCount = subscriptions.filter((subscription) =>
    subscription.status.toLowerCase() === 'past_due'
  ).length;
  const pageInfo = pageTitles[page];

  const changePage = (nextPage: AdminPage) => {
    navigate(`/admin/${nextPage}`);
    setSidebarOpen(false);
    setAccountMenuOpen(false);
  };

  const refresh = () => setRefreshKey((value) => value + 1);

  const submitModeration = async () => {
    if (!moderationDialog) return;
    const notes = moderationNotes.trim();
    const reasonText = `${moderationReason}: ${notes}`;
    if (notes.length < 3 || reasonText.length > 1000) {
      setError('Enter moderation notes that keep the complete reason between 3 and 1000 characters.');
      return;
    }
    setModerationBusy(true);
    setError('');
    try {
      await moderateBroadcast(
        moderationDialog.broadcast.broadcast_id,
        moderationDialog.action,
        reasonText
      );
      setModerationDialog(null);
      setModerationNotes('');
      refresh();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'The moderation request failed.');
    } finally {
      setModerationBusy(false);
    }
  };

  const submitSignOut = async () => {
    setSignOutError('');
    try {
      await signOutCurrentUser();
      navigate('/login', { replace: true });
    } catch (signOutFailure) {
      setSignOutError(signOutFailure instanceof Error ? signOutFailure.message : 'Unable to sign out.');
    }
  };

  const downloadAuditCsv = () => {
    const csv = exportAuditEventsCsv(auditEvents);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'tdtv-admin-audit-events.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="admin-app">
      <button
        type="button"
        className="admin-mobile-menu"
        aria-label={sidebarOpen ? 'Close navigation' : 'Open navigation'}
        aria-expanded={sidebarOpen}
        onClick={() => setSidebarOpen((open) => !open)}
      >
        {sidebarOpen ? <X size={21} /> : <Menu size={21} />}
      </button>
      {sidebarOpen && <button className="admin-mobile-backdrop" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
      <aside className={`admin-sidebar ${sidebarOpen ? 'admin-sidebar--open' : ''}`}>
        <Link to="/admin/overview" className="admin-brand" aria-label="TDTV Admin overview">
          <img className="admin-brand__logo" src={getPublicAssetPath('images/tdtv-header-logo.png')} alt="TDTV" />
          <span className="admin-brand__label">ADMIN</span>
        </Link>
        <nav className="admin-nav" aria-label="Platform administration">
          {pageGroups.map((group) => (
            <section className="admin-nav-group" key={group.label} aria-label={group.label}>
              <h2>{group.label}</h2>
              {group.pages.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`admin-nav-link ${page === item.id ? 'is-active' : ''}`}
                    aria-current={page === item.id ? 'page' : undefined}
                    onClick={() => changePage(item.id)}
                  >
                    <Icon size={19} aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </section>
          ))}
        </nav>
        <div className="admin-account">
          <button
            type="button"
            className="admin-account__trigger"
            aria-expanded={accountMenuOpen}
            aria-haspopup="menu"
            onClick={() => setAccountMenuOpen((open) => !open)}
          >
            <span className="admin-avatar">{(currentUser.name || currentUser.email || 'A').slice(0, 2).toUpperCase()}</span>
            <span className="admin-account__identity">
              <strong>{currentUser.name || currentUser.email || 'Administrator'}</strong>
              <small>Platform Admin</small>
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          {accountMenuOpen && (
            <div className="admin-account__menu" role="menu">
              <span>{currentUser.email}</span>
              {signOutError && <p role="alert">{signOutError}</p>}
              <button type="button" role="menuitem" onClick={() => void submitSignOut()}>
                <LogOut size={16} /> Sign out
              </button>
            </div>
          )}
        </div>
      </aside>

      <main className="admin-main">
        <header className="admin-header">
          <div>
            <span className="admin-eyebrow">{page === 'overview' ? 'Operations' : 'Platform administration'}</span>
            <h1 className="admin-page-title">{pageInfo.title}</h1>
            <p>{pageInfo.subtitle}</p>
          </div>
          <div className="admin-header__right">
            {page === 'overview' && (
              <span className="admin-health">
                <span className="admin-health__dot" />
                <strong>Service status unknown</strong>
                <span title="No verified platform health endpoint is configured.">ⓘ</span>
              </span>
            )}
            <button type="button" className="admin-button admin-button--secondary" onClick={refresh} disabled={loading}>
              <RefreshCw size={16} aria-hidden="true" /> Refresh
            </button>
          </div>
        </header>

        {error && <div className="admin-alert admin-alert--error" role="alert"><AlertTriangle size={18} />{error}</div>}
        {partialErrors.map((message) => (
          <div className="admin-alert admin-alert--warning" role="status" key={message}>
            <AlertTriangle size={18} />{message}
          </div>
        ))}
        {loading && <div className="admin-loading" role="status"><span /> Loading verified platform data…</div>}

        {page === 'overview' && (
          <div className="admin-page-content">
            <section className="admin-stats-grid" aria-label="Platform statistics">
              <button className="admin-stat" type="button" onClick={() => changePage('moderation')}>
                <Radio size={30} />
                <span>Live broadcasts</span>
                <strong>{broadcastDirectoryLoaded ? liveBroadcasts.length : 'Unavailable'}</strong>
                <small>From the public broadcast directory</small>
              </button>
              <button className="admin-stat" type="button" onClick={() => changePage('tournaments')}>
                <Trophy size={30} />
                <span>Active tournaments</span>
                <strong>{activeTournamentCount === null ? 'Unavailable' : activeTournamentCount}</strong>
                <small>Verified backend tournament records</small>
              </button>
              <button className="admin-stat" type="button" onClick={() => changePage('players')}>
                <Users size={30} />
                <span>Registered players</span>
                <strong>Unavailable</strong>
                <small>No shared verified player identity directory</small>
              </button>
              <button className="admin-stat" type="button" onClick={() => changePage('revenue')}>
                <CreditCard size={30} />
                <span>Monthly recurring revenue</span>
                <strong>View report</strong>
                <small>Read current figures from Stripe</small>
              </button>
            </section>

            <section className="admin-card admin-broadcasts">
              <div className="admin-card__heading">
                <div><h2>Live broadcasts</h2><p>Active TDTV publications</p></div>
                <button type="button" className="admin-link-button" onClick={() => changePage('channels')}>Manage channels <ChevronRight size={17} /></button>
              </div>
              {!broadcastDirectoryLoaded || liveBroadcasts.length === 0 ? (
                <EmptyState title={broadcastDirectoryLoaded ? 'No active broadcasts reported' : 'Broadcast directory unavailable'}>
                  {broadcastDirectoryLoaded ? 'The shared broadcast directory currently contains no live sessions.' : broadcastDirectoryError || 'A verified broadcast directory response is required before reporting a zero count.'}
                </EmptyState>
              ) : (
                <div className="admin-broadcast-grid">
                  {liveBroadcasts.slice(0, 3).map((broadcast) => {
                    const target = moderatedBroadcasts.find((item) => item.broadcast_id === broadcast.broadcastId);
                    return (
                      <article className="admin-broadcast-card" key={broadcast.broadcastId}>
                        <div className="admin-broadcast-preview">
                          <span className="admin-live-pill"><span /> LIVE</span>
                          <span className="admin-viewer-count"><Eye size={16} /> {viewers === null ? 'Unavailable' : viewers.filter((viewer) => viewer.broadcast_id === broadcast.broadcastId).length}</span>
                          <div><Radio size={35} /><span>Preview unavailable</span><small>Media is not exposed by the public directory</small></div>
                        </div>
                        <h3>Channel {broadcast.channelNumber}</h3>
                        <p>{broadcast.tournamentName}</p>
                        <div className="admin-broadcast-actions">
                          <button type="button" className="admin-button admin-button--outline" onClick={() => changePage('moderation')}>
                            <Settings size={16} /> Manage
                          </button>
                          <button
                            type="button"
                            className="admin-button admin-button--danger-outline"
                            disabled={!target}
                            title={!target ? 'Refresh Moderation to load the administrative broadcast record.' : 'End this exact broadcast session.'}
                            onClick={() => target && setModerationDialog({ broadcast: target, action: 'TERMINATE' })}
                          >
                            Cut feed
                          </button>
                        </div>
                        <small className="admin-muted">{broadcast.venueName || 'Venue unavailable'}</small>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <AdminViewerSection viewers={viewers} error={viewersError} />

            <div className="admin-overview-bottom">
              <section className="admin-card">
                <div className="admin-card__heading">
                  <div><h2>Tournaments</h2><p>Active and recently updated backend records</p></div>
                  <button type="button" className="admin-link-button" onClick={() => changePage('tournaments')}>View all <ChevronRight size={17} /></button>
                </div>
                {tournaments.length === 0 ? (
                  <EmptyState title={partialErrors.some((item) => item.startsWith('Tournament records:')) ? 'Tournament records unavailable' : 'No tournament records loaded'}>
                    {partialErrors.some((item) => item.startsWith('Tournament records:'))
                      ? 'The tournament query failed; no zero count is being reported.'
                      : 'The shared database table currently contains no records.'}
                  </EmptyState>
                ) : (
                  <div className="admin-table-scroll">
                    <table className="admin-table">
                      <thead><tr><th>Tournament</th><th>Format</th><th>Players</th><th>Status</th></tr></thead>
                      <tbody>
                        {[...tournaments].sort((a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE')).slice(0, 5).map((tournament) => (
                          <tr key={tournament.id}>
                            <td><strong>{tournament.name}</strong><small>{tournament.id}</small></td>
                            <td>{prettyStatus(tournament.format)}</td>
                            <td>{tournament.player_count}</td>
                            <td><StatusBadge status={tournament.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
              <section className="admin-card">
                <div className="admin-card__heading">
                  <div><h2>Recent activity</h2><p>Trusted server-side audit events</p></div>
                  <button type="button" className="admin-link-button" onClick={() => changePage('audit-logs')}>Audit logs <ChevronRight size={17} /></button>
                </div>
                {auditEvents.length === 0 ? (
                  <EmptyState title="No server audit events available">
                    The audit migration records moderation actions; other administrative event sources are not yet wired.
                  </EmptyState>
                ) : (
                  <div className="admin-activity-list">
                    {auditEvents.slice(0, 5).map((event) => (
                      <button key={event.id} type="button" onClick={() => { setSelectedAudit(event); changePage('audit-logs'); }}>
                        <span className="admin-activity-icon"><Activity size={18} /></span>
                        <span><strong>{prettyStatus(event.action)}</strong><small>{event.entity_type} · {event.entity_id ?? 'No entity ID'}</small></span>
                        <time>{relativeTime(event.occurred_at)}</time>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </div>
            {partialErrors.length > 0 && (
              <p className="admin-data-note"><Database size={16} />Some overview sources could not be read. Values are not inferred from local demo data.</p>
            )}
          </div>
        )}

        {page === 'directors' && <AdminDirectors refreshKey={refreshKey} />}

        {page === 'visitors' && <AdminVisitors refreshKey={refreshKey} />}

        {page === 'venues' && <AdminVenueDirectories kind="venues" refreshKey={refreshKey} />}

        {page === 'venue-managers' && <AdminVenueDirectories kind="managers" refreshKey={refreshKey} />}

        {page === 'channels' && (
          <div className="admin-page-content">
            <section className="admin-card admin-system-channel" aria-label="Channel 00 system channel">
              <div><h2>Channel 00</h2><p>Lobby <span className="admin-status admin-status--neutral">System channel</span></p></div>
              <button type="button" className="admin-button admin-button--secondary"
                aria-expanded={new URLSearchParams(location.search).get('lobby') === '1'}
                onClick={() => navigate(new URLSearchParams(location.search).get('lobby') === '1' ? '/admin/channels' : '/admin/channels?lobby=1')}>
                {new URLSearchParams(location.search).get('lobby') === '1' ? 'Close Lobby' : 'Manage Lobby'}
              </button>
            </section>
            {new URLSearchParams(location.search).get('lobby') === '1' && <AdminLobby />}
            <AdminBroadcastChannels broadcasts={broadcasts} loaded={broadcastDirectoryLoaded} error={broadcastDirectoryError} />
            <div className="admin-data-note">
              <AlertTriangle size={17} />Channel inventory is read-only: the shared schema has no safe administrator mutation API or complete TD/venue ownership model. Local demo channel assignments are intentionally excluded.
            </div>
            <h2>Shared channel records</h2>
            <Toolbar search={search} onSearch={setSearch} placeholder="Search channels by name">
              <label className="admin-select-label">
                <span>Status</span>
                <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                  <option value="">All statuses</option>
                  <option value="LIVE">Live</option>
                  <option value="STANDBY">Standby</option>
                  <option value="UP_NEXT">Up next</option>
                </select>
              </label>
            </Toolbar>
            {channels.length === 0 && !loading && !error ? (
              <EmptyState title="No shared channel records found">No channel rows are available in the server channels table.</EmptyState>
            ) : channels.length > 0 && !error ? (
              <section className="admin-card">
                <div className="admin-table-scroll">
                  <table className="admin-table">
                    <thead><tr><th>Channel</th><th>Channel ID</th><th>Owner type</th><th>Owner ID</th><th>Status</th><th>Updated</th></tr></thead>
                    <tbody>
                      {channels.map((channel) => (
                        <tr key={channel.id}>
                          <td><strong>{channel.name}</strong><small>Channel {channel.number}</small></td>
                          <td>{channel.id}</td>
                          <td>{channel.owner_type}</td>
                          <td>{channel.owner_id ?? 'Unassigned'}</td>
                          <td><StatusBadge status={channel.status} /></td>
                          <td>{displayDate(channel.updated_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination page={tablePage} total={channelTotal} onChange={setTablePage} />
              </section>
            ) : null}
          </div>
        )}

        {page === 'tournaments' && (
          <div className="admin-page-content">
            <div className="admin-data-note">
              <AlertTriangle size={17} />New director tournaments appear here after synchronization. Offline changes appear when the director reconnects. Administrative edits and cancellation are withheld to protect bracket integrity.
            </div>
            {cameraCountsError && <div className="admin-data-note" role="alert">{cameraCountsError}</div>}
            <Toolbar search={search} onSearch={setSearch} placeholder="Search tournament names">
              <label className="admin-select-label">
                <span>Status</span>
                <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                  <option value="">All statuses</option>
                  <option value="DRAFT">Draft</option>
                  <option value="READY">Ready</option>
                  <option value="ACTIVE">Active</option>
                  <option value="COMPLETED">Completed</option>
                </select>
              </label>
            </Toolbar>
            <fieldset className="admin-tournament-columns" aria-label="Tournament table columns">
              <legend>Show columns</legend>
              {tournamentOptionalColumns.map((column) => (
                <label key={column.id}>
                  <input
                    type="checkbox"
                    checked={visibleTournamentColumns[column.id]}
                    onChange={(event) => setVisibleTournamentColumns((current) => ({
                      ...current,
                      [column.id]: event.target.checked
                    }))}
                  />
                  {column.label}
                </label>
              ))}
            </fieldset>
            {tournaments.length === 0 && !loading && !error ? (
              <EmptyState title="No shared tournaments found">New tournaments appear after their director synchronizes. Older browser-local tournaments are not imported automatically.</EmptyState>
            ) : tournaments.length > 0 && !error ? (
              <section className="admin-card">
                <TournamentTable tournaments={tournaments} visibleColumns={visibleTournamentColumns} cameraCounts={cameraCounts} />
                <Pagination page={tablePage} total={tournamentTotal} onChange={setTablePage} />
              </section>
            ) : null}
          </div>
        )}

        {page === 'players' && (
          <div className="admin-page-content">
            <div className="admin-data-note">
              <AlertTriangle size={17} />The database stores tournament participant rows, not durable player identities. Each row remains scoped to its tournament; no cross-tournament deduplication, merge, or profile edits are offered.
            </div>
            <div className="admin-player-mode" role="tablist" aria-label="Player directory mode">
              <button type="button" role="tab" aria-selected={participantMode === 'all'} className={participantMode === 'all' ? 'is-selected' : ''} onClick={() => { setParticipantMode('all'); setParticipantTournamentFilter(''); }}>All Players</button>
              <button type="button" role="tab" aria-selected={participantMode === 'tournament'} className={participantMode === 'tournament' ? 'is-selected' : ''} onClick={() => setParticipantMode('tournament')}>By Tournament</button>
            </div>
            <div className="admin-toolbar">
              <label className="admin-search"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search participant names" /></label>
              {participantMode === 'tournament' && (
                <label className="admin-select-label">
                  <span>Tournament</span>
                  <select value={participantTournamentFilter} onChange={(event) => setParticipantTournamentFilter(event.target.value)}>
                    <option value="">All tournament participants</option>
                    {participantTournaments.map((tournament) => <option key={tournament.id} value={tournament.id}>{tournament.name}</option>)}
                  </select>
                </label>
              )}
            </div>
            {participants.length === 0 && !loading && !error ? (
              <EmptyState title="No participant records found">Players only appear after their tournament participant records exist in the shared database.</EmptyState>
            ) : participants.length > 0 && !error ? (
              <section className="admin-card">
                <div className="admin-table-scroll">
                  <table className="admin-table">
                    <thead><tr><th>Participant</th><th>Tournament</th><th>Record ID</th><th>Wins</th><th>Losses</th><th>Status</th><th>Last updated</th></tr></thead>
                    <tbody>
                      {participants.map((participant) => (
                        <tr key={participant.id}>
                          <td><strong>{participant.display_name}</strong><small>Participant record · seed {participant.seed}</small></td>
                          <td>{participant.tournament_name}</td>
                          <td>{participant.id}</td>
                          <td>{participant.wins}</td>
                          <td>{participant.losses}</td>
                          <td><StatusBadge status={participant.eliminated ? 'ELIMINATED' : 'ACTIVE'} /></td>
                          <td>{displayDate(participant.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination page={tablePage} total={participantTotal} onChange={setTablePage} />
              </section>
            ) : null}
          </div>
        )}

        {page === 'revenue' && <AdminRevenue refreshKey={refreshKey} />}

        {page === 'subscriptions' && (
          <div className="admin-page-content">
            <ConversionAnalytics />
            <div className="admin-data-note"><ShieldCheck size={17} />Read-only Stripe records from the existing server synchronization table. No checkout, cancellation, refund, price change, or entitlement mutation is offered.</div>
            <div className="admin-stats-grid admin-stats-grid--compact">
              <Metric label="Subscriptions in current page" value={subscriptions.length ? String(subscriptions.length) : '—'} detail="Results are paginated below" icon={<CreditCard />} />
              <Metric label="Active / trialing total" value={activeSubscriptionCount === null ? 'Unavailable' : String(activeSubscriptionCount)} detail="Counted from all Stripe-synchronized rows" icon={<CheckCircle2 />} />
              <Metric label="Past due" value={subscriptions.length ? String(pastDueSubscriptionCount) : '—'} detail="Current loaded page" icon={<AlertTriangle />} />
            </div>
            {subscriptions.length === 0 && !loading && !error ? (
              <EmptyState title="No Stripe subscription rows available">Confirm that the billing migration is applied and that the trusted administrator RLS policy is active.</EmptyState>
            ) : subscriptions.length > 0 && !error ? (
              <section className="admin-card">
                <Toolbar search={search} onSearch={setSearch} placeholder="Search Stripe subscription ID">
                  <label className="admin-select-label">
                    <span>Status</span>
                    <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                      <option value="">All statuses</option>
                      <option value="active">Active</option>
                      <option value="trialing">Trialing</option>
                      <option value="past_due">Past due</option>
                      <option value="canceled">Canceled</option>
                      <option value="unpaid">Unpaid</option>
                    </select>
                  </label>
                  <label className="admin-select-label">
                    <span>Tier</span>
                    <select value={tierFilter} onChange={(event) => setTierFilter(event.target.value)}>
                      <option value="">All tiers</option>
                      <option value="PRO_PLUS">Pro+</option>
                      <option value="VENUE">Venue</option>
                    </select>
                  </label>
                </Toolbar>
                <div className="admin-table-scroll">
                  <table className="admin-table">
                    <thead><tr><th>Subscription</th><th>Account ID</th><th>Tier</th><th>Status</th><th>Period end</th><th>Cancel at period end</th><th>Mode</th></tr></thead>
                    <tbody>
                      {subscriptions.map((subscription) => (
                        <tr key={subscription.stripe_subscription_id}>
                          <td><strong>{subscription.stripe_subscription_id}</strong><small>Customer {subscription.stripe_customer_id}</small></td>
                          <td>{subscription.user_id}</td>
                          <td>{subscription.tier}</td>
                          <td><StatusBadge status={subscription.status} /></td>
                          <td>{displayDate(subscription.current_period_end)}</td>
                          <td>{subscription.cancel_at_period_end ? 'Yes' : 'No'}</td>
                          <td>{subscription.livemode ? 'Live' : 'Test'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination page={tablePage} total={subscriptionTotal} onChange={setTablePage} />
              </section>
            ) : null}
            <p className="admin-muted">Amounts, billing intervals, customer names, and invoices are not present in the synchronized subscription schema. Entitlement state remains controlled by the verified Stripe webhook reconciliation.</p>
          </div>
        )}

        {page === 'advertisements' && (
          <div className="admin-page-content">
            <PlatformBroadcastOverlays actorId={currentUser.id} />
            <AdminVenueAdvertising />
          </div>
        )}

        {page === 'moderation' && (
          <div className="admin-page-content">
            <div className="admin-data-note">
              <ShieldCheck size={17} />All moderation mutations call the trusted administrator RPC. Termination removes a publication and blocks future authorized relays; an already-established peer-to-peer stream may not be forcibly disconnected by this architecture.
            </div>
            {moderatedBroadcasts.length === 0 && !loading && !error ? (
              <EmptyState title="No moderation records loaded">The moderation migration must be applied and the administrator RPC must be reachable to monitor broadcasts.</EmptyState>
            ) : moderatedBroadcasts.length > 0 && !error ? (
              <div className="admin-moderation-list">
                {moderatedBroadcasts.map((broadcast) => (
                  <article className="admin-card admin-moderation-card" key={broadcast.broadcast_id}>
                    <div className="admin-moderation-card__head">
                      <div><span className="admin-eyebrow">Channel {broadcast.channel_id}</span><h2>{broadcast.title}</h2><p>Session {broadcast.broadcast_id}</p></div>
                      <StatusBadge status={broadcast.status} />
                    </div>
                    <dl>
                      <div><dt>Director account</dt><dd>{broadcast.owner_id}</dd></div>
                      <div><dt>Channel restriction</dt><dd>{broadcast.channel_restriction ?? 'None'}</dd></div>
                      <div><dt>Director access</dt><dd>{broadcast.director_revoked ? 'Revoked' : 'Allowed'}</dd></div>
                      <div><dt>Last updated</dt><dd>{displayDate(broadcast.updated_at)}</dd></div>
                    </dl>
                    <div className="admin-moderation-actions">
                      <button type="button" className="admin-button admin-button--danger" disabled={moderationBusy} onClick={() => setModerationDialog({ broadcast, action: 'TERMINATE' })}>End current broadcast</button>
                      {broadcast.channel_restriction
                        ? <button type="button" className="admin-button admin-button--secondary" disabled={moderationBusy} onClick={() => setModerationDialog({ broadcast, action: 'RESTORE_CHANNEL' })}>Restore channel</button>
                        : <button type="button" className="admin-button admin-button--secondary" disabled={moderationBusy} onClick={() => setModerationDialog({ broadcast, action: 'SUSPEND_CHANNEL' })}>Suspend channel</button>}
                      {broadcast.director_revoked
                        ? <button type="button" className="admin-button admin-button--secondary" disabled={moderationBusy} onClick={() => setModerationDialog({ broadcast, action: 'RESTORE_DIRECTOR' })}>Restore broadcaster</button>
                        : <button type="button" className="admin-button admin-button--secondary" disabled={moderationBusy} onClick={() => setModerationDialog({ broadcast, action: 'REVOKE_DIRECTOR' })}>Suspend broadcaster</button>}
                    </div>
                  </article>
                ))}
              </div>
            ) : null}
            <section className="admin-card">
              <div className="admin-card__heading"><div><h2>Moderation history</h2><p>Latest server-recorded actions</p></div></div>
              {moderationHistory.length === 0 ? <EmptyState title="No moderation actions recorded">Completed actions will appear here after the moderation migration is applied.</EmptyState> : (
                <div className="admin-table-scroll">
                  <table className="admin-table">
                    <thead><tr><th>Time</th><th>Action</th><th>Channel</th><th>Administrator</th><th>Reason</th></tr></thead>
                    <tbody>{moderationHistory.map((entry) => (
                      <tr key={entry.id}><td>{displayDate(entry.occurred_at)}</td><td>{prettyStatus(entry.action)}</td><td>{entry.channel_id}</td><td>{entry.actor_id}</td><td>{entry.reason}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {page === 'audit-logs' && (
          <div className="admin-page-content">
            <div className="admin-data-note"><ShieldCheck size={17} />Authenticated administrators have read-only access. Direct client inserts, updates, and deletes are revoked. This event feed currently receives broadcast moderation events only.</div>
            <div className="admin-card__heading admin-audit-toolbar">
              <div><span className="admin-eyebrow">Platform history</span><p>{auditTotal} events reported</p></div>
              <button type="button" className="admin-button admin-button--secondary" onClick={downloadAuditCsv} disabled={auditEvents.length === 0}>
                <ArrowDownToLine size={16} /> Export loaded rows
              </button>
            </div>
            <Toolbar search={search} onSearch={setSearch} placeholder="Search audit actions">
              <label className="admin-select-label">
                <span>Category</span>
                <select value={auditCategoryFilter} onChange={(event) => setAuditCategoryFilter(event.target.value)}>
                  <option value="">All categories</option>
                  <option value="moderation">Moderation</option>
                  <option value="channel">Channel</option>
                  <option value="tournament">Tournament</option>
                  <option value="player">Player</option>
                  <option value="subscription">Subscription</option>
                  <option value="advertising">Advertising</option>
                  <option value="settings">Settings</option>
                  <option value="access">Access</option>
                  <option value="system">System</option>
                </select>
              </label>
            </Toolbar>
            {auditEvents.length === 0 && !loading && !error ? (
              <EmptyState title="No server audit events found">Apply the platform audit migration; moderation actions are copied into this append-only trail.</EmptyState>
            ) : auditEvents.length > 0 && !error ? (
              <section className="admin-card">
                <div className="admin-table-scroll">
                  <table className="admin-table">
                    <thead><tr><th>Timestamp</th><th>Administrator</th><th>Category</th><th>Action</th><th>Target</th><th>Outcome</th><th>Request ID</th><th>Details</th></tr></thead>
                    <tbody>{auditEvents.map((event) => (
                      <tr key={event.id}>
                        <td>{displayDate(event.occurred_at)}</td>
                        <td>{event.actor_id ?? 'System'}</td>
                        <td>{event.event_category}</td>
                        <td>{prettyStatus(event.action)}</td>
                        <td>{event.entity_type}<small>{event.entity_id ?? 'No entity ID'}</small></td>
                        <td><StatusBadge status={event.outcome} /></td>
                        <td>{event.request_id}</td>
                        <td><button className="admin-icon-button" type="button" aria-label={`Inspect event ${event.id}`} onClick={() => setSelectedAudit(event)}><Eye size={17} /></button></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
                <Pagination page={tablePage} total={auditTotal} onChange={setTablePage} />
              </section>
            ) : null}
          </div>
        )}

        {page === 'settings' && (
          <div className="admin-page-content">
            <div className="admin-alert admin-alert--warning"><AlertTriangle size={18} />Broadcast logos are managed in Broadcast Overlays, and Channel 00 messages are managed in Channels.</div>
            <section className="admin-card admin-settings-card">
              <div className="admin-card__heading"><div><h2>Service and integration status</h2><p>Only status observable by this application is shown.</p></div></div>
              <dl className="admin-settings-list">
                <div><dt>Supabase client configuration</dt><dd><StatusBadge status={isSupabaseConfigured ? 'Configured' : 'Unavailable'} /></dd></div>
                <div><dt>Verified infrastructure health</dt><dd><StatusBadge status="Unknown" /></dd></div>
                <div><dt>Server-side platform settings</dt><dd><StatusBadge status="Not configured" /></dd></div>
                <div><dt>Stripe secrets</dt><dd>Server-side only; not exposed to this page.</dd></div>
                <div><dt>Maintenance mode</dt><dd>Not implemented. No production setting was changed.</dd></div>
              </dl>
            </section>
          </div>
        )}

        <footer className="admin-footer">
          <span>TDTV Platform Administration</span>
          <span>{currentUser.email || 'Authenticated administrator'} · {tournamentsInBrowser.length ? 'Local tournament cache is not used for global counts' : 'Local data excluded from platform metrics'}</span>
        </footer>
      </main>

      {moderationDialog && (
        <div className="admin-dialog-backdrop" role="presentation">
          <section className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="moderation-dialog-title">
            <button type="button" className="admin-dialog__close" aria-label="Close dialog" onClick={() => setModerationDialog(null)}><X size={19} /></button>
            <span className="admin-eyebrow">Confirm administrative action</span>
            <h2 id="moderation-dialog-title">{prettyStatus(moderationDialog.action)}</h2>
            <p>This action targets broadcast session <strong>{moderationDialog.broadcast.broadcast_id}</strong> on channel <strong>{moderationDialog.broadcast.channel_id}</strong>. It will not alter tournament results.</p>
            <label className="admin-dialog__field"><span>Moderation reason</span>
              <select value={moderationReason} onChange={(event) => setModerationReason(event.target.value as ModerationReason)}>
                {moderationReasons.map((reason) => <option key={reason}>{reason}</option>)}
              </select>
            </label>
            <label className="admin-dialog__field"><span>Administrative notes {moderationReason === 'Other' ? '(required)' : '(required)'}</span>
              <textarea value={moderationNotes} maxLength={1000 - moderationReason.length - 2} rows={4} onChange={(event) => setModerationNotes(event.target.value)} placeholder="Record the reason for this action." />
            </label>
            <div className="admin-dialog__actions">
              <button type="button" className="admin-button admin-button--secondary" onClick={() => setModerationDialog(null)} disabled={moderationBusy}>Cancel</button>
              <button type="button" className="admin-button admin-button--danger" onClick={() => void submitModeration()} disabled={moderationBusy}>
                {moderationBusy ? 'Submitting…' : 'Confirm action'}
              </button>
            </div>
          </section>
        </div>
      )}

      {selectedAudit && (
        <div className="admin-dialog-backdrop" role="presentation">
          <section className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="audit-dialog-title">
            <button type="button" className="admin-dialog__close" aria-label="Close dialog" onClick={() => setSelectedAudit(null)}><X size={19} /></button>
            <span className="admin-eyebrow">Audit event {selectedAudit.id}</span>
            <h2 id="audit-dialog-title">{prettyStatus(selectedAudit.action)}</h2>
            <dl className="admin-event-detail">
              <div><dt>Time</dt><dd>{displayDate(selectedAudit.occurred_at)}</dd></div>
              <div><dt>Administrator</dt><dd>{selectedAudit.actor_id ?? 'System'}</dd></div>
              <div><dt>Request correlation ID</dt><dd>{selectedAudit.request_id}</dd></div>
              <div><dt>Target</dt><dd>{selectedAudit.entity_type} · {selectedAudit.entity_id ?? 'No ID'}</dd></div>
              <div><dt>Reason</dt><dd>{selectedAudit.reason ?? 'Not recorded'}</dd></div>
              <div><dt>Previous values</dt><dd><pre>{JSON.stringify(selectedAudit.previous_values, null, 2)}</pre></dd></div>
              <div><dt>Updated values</dt><dd><pre>{JSON.stringify(selectedAudit.new_values, null, 2)}</pre></dd></div>
            </dl>
            <div className="admin-dialog__actions"><button type="button" className="admin-button admin-button--primary" onClick={() => setSelectedAudit(null)}>Close</button></div>
          </section>
        </div>
      )}
    </div>
  );
}

function Toolbar({
  search, onSearch, placeholder, children
}: { search: string; onSearch: (value: string) => void; placeholder: string; children?: ReactNode }) {
  return (
    <div className="admin-toolbar">
      <label className="admin-search"><Search size={18} /><input value={search} onChange={(event) => onSearch(event.target.value)} placeholder={placeholder} /></label>
      {children}
    </div>
  );
}

function Metric({ label, value, detail, icon }: { label: string; value: string; detail: string; icon: ReactNode }) {
  return (
    <article className="admin-stat admin-stat--static">
      <span className="admin-stat__icon">{icon}</span>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}
