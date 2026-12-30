import { useEffect, useMemo, useState } from 'react';
import { loadTdtvBracket, type PublicBracket, type PublicBracketMatch } from '@/lib/tdtvBracket';
import './TdtvBracket.css';

const STAGE_ORDER: Record<PublicBracketMatch['stage'], number> = {
  WINNERS: 0, SINGLE: 1, LOSERS: 2, FINAL: 3, RESET_FINAL: 4
};

function roundTitle(stage: PublicBracketMatch['stage'], round: number): string {
  if (stage === 'WINNERS') return `Winners Bracket · Round ${round}`;
  if (stage === 'LOSERS') return `Losers Bracket · Round ${round}`;
  if (stage === 'FINAL') return 'Grand Final';
  if (stage === 'RESET_FINAL') return 'Bracket Reset Final';
  return `Round ${round}`;
}

export function TdtvBracketBoard({ bracket }: { bracket: PublicBracket }) {
  const rounds = useMemo(() => {
    const groups = new Map<string, { stage: PublicBracketMatch['stage']; round: number; matches: PublicBracketMatch[] }>();
    for (const match of bracket.matches) {
      const key = `${match.stage}-${match.round}`;
      const group = groups.get(key) ?? { stage: match.stage, round: match.round, matches: [] };
      group.matches.push(match);
      groups.set(key, group);
    }
    return Array.from(groups.values())
      .sort((a, b) => STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage] || a.round - b.round)
      .map((group) => ({ ...group, matches: group.matches.sort((a, b) => a.slot - b.slot) }));
  }, [bracket.matches]);
  const names = useMemo(() => new Map(bracket.players.map((player) => [player.id, player.displayName])), [bracket.players]);

  if (!bracket.bracketGenerated || rounds.length === 0) {
    return <p className="tdtv-bracket__message">The tournament bracket has not been generated yet.</p>;
  }

  return (
    <div className="tdtv-bracket__board" aria-label={`${bracket.name} bracket`}>
      {rounds.map((group) => (
        <section className="tdtv-bracket__round" key={`${group.stage}-${group.round}`}>
          <h3>{roundTitle(group.stage, group.round)}</h3>
          {group.matches.map((match) => (
            <div className="tdtv-bracket__match" key={match.id}>
              <span className="tdtv-bracket__match-label">
                Match {match.slot + 1} · {match.state.replace('_', ' ')}
                {match.raceTo && match.state !== 'BYE' ? ` · Race to ${match.raceTo}` : ''}
              </span>
              {[0, 1].map((index) => {
                const entrant = match.entrants[index];
                const label = entrant ? names.get(entrant) ?? 'Unknown player' : match.state === 'BYE' ? 'Bye' : 'To be determined';
                return (
                  <div className={`tdtv-bracket__entrant${entrant && entrant === match.winnerId ? ' is-winner' : ''}`} key={index}>
                    <span>{label}</span>
                    {entrant && entrant === match.winnerId ? <span>Winner</span> : null}
                  </div>
                );
              })}
              {match.score ? <span className="tdtv-bracket__score">Score: {match.score}</span> : null}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export default function TdtvBracket({ broadcastId }: { broadcastId: string | null }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ broadcastId: string; bracket: PublicBracket | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const bracket = result?.broadcastId === broadcastId ? result.bracket : null;

  useEffect(() => {
    if (!open || !broadcastId) return;
    let active = true;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const next = await loadTdtvBracket(broadcastId);
        if (active) {
          setResult({ broadcastId, bracket: next });
          setError('');
        }
      } catch (failure) {
        if (active) setError(failure instanceof Error ? failure.message : 'Unable to load the tournament bracket.');
      } finally {
        inFlight = false;
        if (active) setLoading(false);
      }
    };
    setLoading(true);
    setError('');
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [broadcastId, open]);

  return (
    <details className="tdtv-bracket" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Tournament Bracket</summary>
      <div className="tdtv-bracket__content">
        {!broadcastId ? <p className="tdtv-bracket__message">No tournament is currently selected.</p> : null}
        {broadcastId && loading && !bracket ? <p className="tdtv-bracket__message" role="status">Loading bracket…</p> : null}
        {broadcastId && error ? <p className="tdtv-bracket__error" role="alert">{error}</p> : null}
        {broadcastId && !loading && !error && result?.broadcastId === broadcastId && !bracket ? (
          <p className="tdtv-bracket__message">The bracket is not available for this broadcast.</p>
        ) : null}
        {broadcastId && bracket ? <TdtvBracketBoard bracket={bracket} /> : null}
      </div>
    </details>
  );
}
