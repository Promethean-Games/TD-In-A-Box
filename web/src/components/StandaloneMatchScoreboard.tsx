import { Link } from 'react-router-dom';
import { pendingStandaloneWinner, type MatchPlayer } from '@/lib/standaloneMatch';
import type { StandaloneMatchCommand, StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import MatchDialog from '@/components/MatchDialog';

interface Props {
  match: StoredStandaloneMatch;
  busy: boolean;
  pending: boolean;
  canEdit: boolean;
  winnerOpen: boolean;
  onAction: (command: StandaloneMatchCommand) => void;
  onWinnerOpenChange: (open: boolean) => void;
}

export default function StandaloneMatchScoreboard({
  match, busy, pending, canEdit, winnerOpen, onAction, onWinnerOpenChange
}: Props) {
  const { details, score } = match;
  const completed = match.status === 'COMPLETED';
  const pendingWinner = pendingStandaloneWinner(details, score);
  const disabled = busy || pending || completed;

  return <>
    <section className="match-scoreboard" aria-label="Scoreboard">
      {([0, 1] as const).map((player: MatchPlayer) => (
        <div className={`match-score-player${score.winner === player ? ' match-winner' : ''}`} key={player}>
          {score.winner === player && <strong>Winner</strong>}
          <h2>{details.players[player].name}</h2>
          {details.players[player].comment && <p>{details.players[player].comment}</p>}
          <p>Race to {details.players[player].raceTo}</p>
          <strong className="match-score" aria-label={`${details.players[player].name} score ${score.scores[player]}`}>{score.scores[player]}</strong>
          <p>{score.breaker === player ? '● Current breaker' : 'Not breaking'}</p>
          {!completed && <>
            <button type="button" className="match-add" disabled={disabled || pendingWinner !== null || score.scores[player] >= details.players[player].raceTo} onClick={() => onAction({ action: 'SCORE', player, delta: 1 })}>+ Add rack</button>
            <button type="button" disabled={disabled || score.scores[player] === 0} onClick={() => onAction({ action: 'SCORE', player, delta: -1 })}>− Remove rack</button>
            <button type="button" disabled={disabled || score.breaker === player} onClick={() => onAction({ action: 'BREAKER', player })}>Set breaker</button>
          </>}
        </div>
      ))}
    </section>
    {!completed && <div className="match-actions">
      <button type="button" disabled={disabled || score.history.length === 0} onClick={() => onAction({ action: 'UNDO' })}>Undo last score</button>
      {pendingWinner !== null && <button type="button" disabled={disabled} onClick={() => onWinnerOpenChange(true)}>Confirm winner</button>}
      {canEdit && <Link to={`/match/${match.tournamentId}/edit`}>Edit scheduled match</Link>}
    </div>}
    {winnerOpen && pendingWinner !== null && <MatchDialog title="Confirm Winner" onCancel={() => { if (!busy) onWinnerOpenChange(false); }}>
      <p>{details.players[pendingWinner].name} wins {score.scores[0]}–{score.scores[1]}.</p>
      <div className="match-actions">
        <button type="button" disabled={disabled} onClick={() => onAction({ action: 'CONFIRM_WINNER' })}>Confirm Winner</button>
        <button type="button" disabled={busy} onClick={() => onWinnerOpenChange(false)}>Return to Scoring</button>
      </div>
    </MatchDialog>}
  </>;
}
