import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getCurrentUser, getUserTierLabel } from '@/lib/auth';
import { useTournamentStore } from '@/store/tournamentStore';
import DirectorWelcomeModal from '@/components/DirectorWelcomeModal';
import { trackConversion } from '@/lib/conversionAnalytics';
import { getPublicAssetPath } from '@/lib/appPaths';
import { getOpenStandaloneMatches, type StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import { standaloneMatchTitle } from '@/lib/standaloneMatch';
import { formatRaceSummary } from '@/lib/tournament';
import './Dashboard.css';

export default function Dashboard() {
  const { tournaments, fetchTournaments, loading, error } = useTournamentStore();
  const currentUser = getCurrentUser();
  const [matches, setMatches] = useState<StoredStandaloneMatch[]>([]);
  const [matchError, setMatchError] = useState('');
  useEffect(() => {
    fetchTournaments();
  }, [fetchTournaments]);
  useEffect(() => {
    let active = true;
    if (currentUser.id !== 'guest-user') {
      void getOpenStandaloneMatches().then((items) => {
        if (active) setMatches(items);
      }).catch((reason: unknown) => {
        if (active) setMatchError(reason instanceof Error ? reason.message : 'Unable to load matches.');
      });
    }
    return () => { active = false; };
  }, [currentUser.id]);

  const quickActions = [
    { title: 'Create Tournament', subtitle: 'Start a new event', icon: '🏆', href: '/tournament/new' },
    { title: 'Broadcast a Match', subtitle: 'Schedule or stream a head-to-head match', icon: '🎱', href: '/match/new' },
    { title: 'Manage Tournaments', subtitle: 'Open drafts and live events', icon: '📋', href: '/tournaments' },
    { title: 'Manage ToC', subtitle: 'Seasons & qualifiers', icon: '📅', href: '/toc' },
    { title: 'Go Live', subtitle: 'Broadcast setup', icon: '📺', href: '/tv-guide' }
  ];

  const safePlayerCount = (players: unknown) => {
    if (Array.isArray(players)) return players.length;
    if (typeof players === 'number') return players;
    return 0;
  };

  const tournamentList = Array.isArray(tournaments) ? tournaments : [];

  const featuredTournaments = tournamentList.filter((tournament) => !tournament.isTemplate && tournament.eventType !== 'STANDALONE_MATCH' && tournament.status === 'ACTIVE').slice(0, 2).map((tournament) => ({
    ...tournament,
    href: `/tournament/${tournament.id}`,
    players: safePlayerCount(tournament.players),
    status: String(tournament.status || 'DRAFT')
  }));

  const events = tournamentList.filter((tournament) => !tournament.isTemplate);
  const selectedMetrics = [
    { id: 'active', label: 'Active Tournaments', value: events.filter((event) => event.status === 'ACTIVE').length, tone: 'green' },
    { id: 'completed', label: 'Completed Tournaments', value: events.filter((event) => event.status === 'COMPLETED').length, tone: 'blue' },
    { id: 'entries', label: 'Player Entries', value: events.reduce((sum, event) => sum + safePlayerCount(event.players), 0), tone: 'violet' }
  ];

  if (loading) return <div className="dashboard-loading">Loading tournaments...</div>;

  return (
    <div className="dashboard-shell">
      <DirectorWelcomeModal user={currentUser} />
      <aside className="dashboard-sidebar">
        <div className="sidebar-brand">
          <img className="brand-mark" src={getPublicAssetPath('images/tdtv-header-logo.png')} alt="TDTV" />
          <span>Live Billiards Tournaments</span>
        </div>

        <nav className="sidebar-nav" aria-label="Sidebar navigation">
          <Link className="sidebar-link active" to="/">
            <span className="icon">🏠</span> Dashboard
          </Link>
          <Link className="sidebar-link" to="/tournaments">
            <span className="icon">🏆</span> Tournaments
          </Link>
          <Link className="sidebar-link" to="/toc">
            <span className="icon">📚</span> Tournament of Champions
          </Link>
          <Link className="sidebar-link" to="/tv-guide">
            <span className="icon">📡</span> Broadcast
          </Link>
        </nav>

        <div className="sidebar-card">
          <span className="title">Current plan</span>
          <div className="plan-row">
            <div className="plan"><span>{getUserTierLabel(currentUser)}</span></div>
            <Link className="account-settings-link" to="/account" aria-label="Account settings">
              ⚙ Account
            </Link>
          </div>
          {currentUser.role === 'PLATFORM_ADMIN' ? (
            <Link className="upgrade-btn upgrade-btn--link" to="/admin">
              Open Admin Console
            </Link>
          ) : currentUser.tier === 'BASIC' ? (
            <>
              <p>Unlock more powerful tournament and broadcasting tools.</p>
              <Link className="director-gold-button" to="/account?section=billing&origin=dashboard&feature=general"
                onClick={() => trackConversion('upgrade_button_clicked', 'dashboard', 'general')}>Upgrade to Pro+</Link>
            </>
          ) : (
            <Link className="upgrade-btn upgrade-btn--link" to="/account?section=billing">Manage Subscription</Link>
          )}
        </div>
      </aside>

      <main className="dashboard-main">
        {error && <p role="alert">{error}</p>}
        {matchError && <p role="alert">Matches could not be loaded: {matchError}</p>}
        <section className="hero-row">
          <div>
            <div className="eyebrow">OPERATIONS</div>
            <h1 className="hero-title">Welcome back, {currentUser.name || 'Director'}.</h1>
            <p className="hero-subtitle">Run tournaments. Build players. Grow the game.</p>
          </div>

        </section>

        <section className="quick-actions">
          {quickActions.map(({ title, subtitle, icon, href }) => (
            <Link key={title} className="action-card" to={href}>
              <div className="icon-box" aria-hidden="true">{icon}</div>
              <div>
                <strong>{title}</strong>
                <span>{subtitle}</span>
              </div>
            </Link>
          ))}
        </section>

        <section className="metric-grid" data-empty={selectedMetrics.length === 0 ? 'true' : 'false'}>
          {selectedMetrics.map((metric) => (
            <article key={metric.id} className={`metric-card metric-card--${metric.tone}`}>
              <div className="metric-card__header">
                <span className="metric-card__icon">◉</span>
                <span>{metric.label}</span>
              </div>
              <div className="metric-card__body">
                <strong>{metric.value}</strong>
              </div>
            </article>
          ))}
        </section>

        <section className="content-grid">
          <div className="panel">
            <div className="panel-header">
                <h3>Upcoming and Active Events</h3>
                <Link className="link-inline" to="/tournaments">View All</Link>
              </div>

              {featuredTournaments.length === 0 && matches.length === 0 ? (
                <div className="empty-state-panel">
                  <h4>No live events yet</h4>
                  <p>Start a tournament to see it here.</p>
                </div>
              ) : (
                <div className="tournament-list">
                  {featuredTournaments.map((tournament) => (
                    <div key={tournament.id}><Link className="tournament-item" to={tournament.href}>
                      <div className="thumb" aria-hidden="true" />
                      <div className="item-copy">
                        <div className="meta">
                          <span className="status-pill">{String(tournament.status)}</span>
                          <span>{tournament.format}</span>
                          {formatRaceSummary(tournament) && <span>{formatRaceSummary(tournament)}</span>}
                        </div>
                        <h4>{tournament.name}</h4>
                        <div className="item-stats">
                          <span>{tournament.players} players</span>
                        </div>
                      </div>
                      <div className="badge-arrow" aria-hidden="true">›</div>
                    </Link></div>
                  ))}
                  {matches.map((match) => (
                    <div key={match.tournamentId}><Link className="tournament-item" to={`/tournament/${match.tournamentId}?standalone=1&prepare=1`}>
                      <div className="thumb" aria-hidden="true" />
                      <div className="item-copy">
                        <div className="meta"><span className="status-pill">Match</span><span>{match.status === 'COMPLETED' ? 'Final · Broadcast active' : match.status === 'IN_PROGRESS' ? 'In progress' : 'Scheduled'}</span></div>
                        <h4>{standaloneMatchTitle(match.details)}</h4>
                        <div className="item-stats"><span>{match.details.gameType} · {new Date(match.details.scheduledStart).toLocaleString()}</span></div>
                      </div>
                      <div className="badge-arrow" aria-hidden="true">›</div>
                    </Link></div>
                  ))}
                </div>
              )}
            </div>

          <div className="panel panel--full-width">
            <div className="panel-header">
              <h3>Quick Access</h3>
              <Link className="link-inline" to="/tournaments">Manage</Link>
            </div>

            <div className="quick-access-grid">
              <Link className="quick-access-item" to="/tournament/new">
                <span className="icon">🏆</span>
                <div>
                  <strong>Players</strong>
                  <small>Roster &amp; entry management</small>
                </div>
              </Link>
              <Link className="quick-access-item" to="/tv-guide">
                <span className="icon">📡</span>
                <div>
                  <strong>Broadcast</strong>
                  <small>Stream control and guide</small>
                </div>
              </Link>
              <Link className="quick-access-item" to="/tournament/new">
                <span className="icon">⚙️</span>
                <div>
                  <strong>Settings</strong>
                  <small>Tournament configuration</small>
                </div>
              </Link>
            </div>
          </div>
        </section>

        <footer className="dashboard-footer">
          <Link to="/privacy-policy">Privacy Policy</Link>
          <span>·</span>
          <Link to="/terms-of-service">Terms of Service</Link>
        </footer>
      </main>

    </div>
  );
}
