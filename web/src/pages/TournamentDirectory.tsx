import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  REGISTRATION_STATE_LABELS, formatWhen, joinPath, registrationRpc, signInPath,
  type ParticipationHistory, type TournamentCard
} from '@/lib/registration';
import { formatRaceSummary } from '@/lib/tournament';
import { usePolled, useSessionUser } from '@/lib/registrationHooks';
import '@/components/Join.css';

export default function TournamentDirectory({ kind }: { kind: 'venue' | 'director' }) {
  const slug = (useParams().slug ?? '').toLowerCase();
  const navigate = useNavigate();
  const user = useSessionUser();
  const load = useCallback(() => registrationRpc<{ name: string; tournaments: TournamentCard[] } | null>(
    'list_public_tournaments', { p_kind: kind, p_slug: slug }), [kind, slug]);
  const loadHistory = useCallback(() => registrationRpc<ParticipationHistory>('get_my_participation_history'), []);
  const list = usePolled(load, 30000);
  const history = usePolled(user?.id ? loadHistory : null, 600000);
  const [error, setError] = useState('');
  const favorite = Boolean(history.data?.favorites.some((item) => item.kind === kind && item.slug === slug));

  const toggleFavorite = () => {
    if (!user) { navigate(signInPath(`/${kind}/${slug}`)); return; }
    setError('');
    void registrationRpc('set_participant_favorite', { p_kind: kind, p_slug: slug, p_favorite: !favorite })
      .then(history.reload, (failure: unknown) => setError(failure instanceof Error ? failure.message : 'Unable to save.'));
  };

  if (!list.data) {
    return <div className="join-page"><p role="status">
      {list.data === null ? 'This page was not found. Check the link.' : list.error || 'Loading tournaments…'}
    </p></div>;
  }

  return (
    <div className="join-page">
      <header className="join-card">
        <h1>{list.data.name}</h1>
        <p className="join-muted">Active and upcoming {kind === 'venue' ? 'tournaments at this venue' : 'tournaments from this director'}</p>
        <button type="button" className="join-button" aria-pressed={favorite} onClick={toggleFavorite}>
          {favorite ? '★ Favorite' : '☆ Add to favorites'}
        </button>
        {error && <p className="join-error" role="alert">{error}</p>}
      </header>
      {!list.data.tournaments.length && <p className="join-card">No public tournaments are scheduled right now. This link stays the same — check back soon.</p>}
      {list.data.tournaments.map((tournament) => (
        <article className="join-card" key={tournament.code}>
          <h2>{tournament.name}</h2>
          <p>{formatWhen(tournament)}{tournament.venueName ? ` · ${tournament.venueName}` : ''}
            {formatRaceSummary(tournament) ? ` · ${formatRaceSummary(tournament)}` : ''}</p>
          <p className={`join-badge join-badge--${tournament.registrationState.toLowerCase()}`}>{REGISTRATION_STATE_LABELS[tournament.registrationState]}</p>
          <p className="join-muted">{tournament.registered} of {tournament.capacity} players</p>
          <Link className="join-button join-button--primary" to={joinPath(tournament.code)}>View tournament</Link>
        </article>
      ))}
    </div>
  );
}
