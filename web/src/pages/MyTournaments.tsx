import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { joinPath, registrationRpc, signInPath, type ParticipationHistory } from '@/lib/registration';
import { usePolled, useSessionUser } from '@/lib/registrationHooks';
import '@/components/Join.css';

export function summarizeHistory(history: ParticipationHistory) {
  const headToHead = new Map<string, { wins: number; losses: number }>();
  let wins = 0;
  let losses = 0;
  history.tournaments.flatMap((tournament) => tournament.matches).forEach((match) => {
    if (match.won) wins++; else losses++;
    if (!match.opponent) return;
    const record = headToHead.get(match.opponent) ?? { wins: 0, losses: 0 };
    if (match.won) record.wins++; else record.losses++;
    headToHead.set(match.opponent, record);
  });
  return { wins, losses, headToHead: [...headToHead].sort((a, b) => a[0].localeCompare(b[0])) };
}

export default function MyTournaments() {
  const user = useSessionUser();
  const load = useCallback(() => registrationRpc<ParticipationHistory>('get_my_participation_history'), []);
  const history = usePolled(user?.id ? load : null, 30000);

  if (user === null) {
    return <div className="join-page"><div className="join-card"><h1>My tournaments</h1>
      <Link className="join-button join-button--primary" to={signInPath('/my-tournaments')}>Sign in</Link></div></div>;
  }
  if (!history.data) return <div className="join-page"><p role="status">{history.error || 'Loading…'}</p></div>;
  const summary = summarizeHistory(history.data);

  return (
    <div className="join-page">
      <header className="join-card">
        <h1>My tournaments</h1>
        <p>{summary.wins} matches won · {summary.losses} lost</p>
      </header>
      <section className="join-card" aria-label="Tournament history">
        <h2>History</h2>
        {!history.data.tournaments.length && <p>You have not joined a tournament yet.</p>}
        <ul className="join-list">
          {history.data.tournaments.map((tournament) => (
            <li key={tournament.code}>
              <Link to={joinPath(tournament.code)}><strong>{tournament.name}</strong></Link>
              <span className="join-muted">{tournament.date ? new Date(tournament.date).toLocaleDateString() : ''}</span>
              {tournament.finish != null && <span>Finish: {tournament.finish}</span>}
              {tournament.matches.map((match, index) =>
                <span key={index}>{match.won ? 'Won' : 'Lost'} vs {match.opponent ?? 'opponent'}{match.score ? ` (${match.score})` : ''}</span>)}
            </li>
          ))}
        </ul>
      </section>
      {Boolean(summary.headToHead.length) && <section className="join-card" aria-label="Head to head">
        <h2>Head to head</h2>
        <ul className="join-list">
          {summary.headToHead.map(([name, record]) => <li key={name}>{name}: {record.wins}–{record.losses}</li>)}
        </ul>
      </section>}
      {Boolean(history.data.favorites.length) && <section className="join-card" aria-label="Favorites">
        <h2>Favorites</h2>
        <ul className="join-list">
          {history.data.favorites.map((item) => <li key={`${item.kind}/${item.slug}`}>
            <Link to={`/${item.kind}/${item.slug}`}>{item.kind === 'venue' ? 'Venue' : 'Director'}: {item.slug.replace(/-/g, ' ')}</Link>
          </li>)}
        </ul>
      </section>}
    </div>
  );
}
