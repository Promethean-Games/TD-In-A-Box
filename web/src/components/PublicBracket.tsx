import type { PublicBracket as Bracket } from '@/lib/registration';
import './Join.css';

export default function PublicBracket({ bracket, playerId }: { bracket: Bracket; playerId?: string }) {
  if (!bracket.matches.length) return <p>The bracket has not been generated yet.</p>;
  const names = new Map(bracket.players.map((player) => [player.id, player.name]));
  const tableByMatch = new Map(Object.entries(bracket.tables).map(([table, matchId]) => [matchId, table]));
  const groups = new Map<string, Bracket['matches']>();
  [...bracket.matches]
    .sort((a, b) => (a.stage ?? '').localeCompare(b.stage ?? '') || a.round - b.round || a.slot - b.slot)
    .forEach((match) => {
      const stage = match.stage ? `${match.stage.charAt(0)}${match.stage.slice(1).toLowerCase().replace(/_/g, ' ')} ` : '';
      const key = `${stage}Round ${match.round}`;
      groups.set(key, [...(groups.get(key) ?? []), match]);
    });

  return (
    <div className="join-bracket" tabIndex={0} aria-label="Tournament bracket">
      {[...groups].map(([label, matches]) => (
        <div className="join-bracket__round" key={label}>
          <h3>{label}</h3>
          {matches.map((match) => {
            const mine = Boolean(playerId && match.entrants.includes(playerId));
            const table = tableByMatch.get(match.id);
            return (
              <div key={match.id} className={`join-bracket__match${mine ? ' join-bracket__match--mine' : ''}`}>
                {mine && <strong>Your match</strong>}
                {[0, 1].map((index) => {
                  const id = match.entrants[index];
                  const name = id ? names.get(id) ?? 'Player' : match.state === 'BYE' ? 'Bye' : 'To be decided';
                  return <span key={index}>{id && id === match.winnerId ? <strong>{name} ✓</strong> : name}</span>;
                })}
                {match.raceTo && match.state !== 'BYE' && <span className="join-muted">Race to {match.raceTo}</span>}
                {match.score && <span className="join-muted">Score {match.score}</span>}
                {table && match.state !== 'COMPLETE' && match.state !== 'COMPLETED' && <span>Table {table}</span>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
