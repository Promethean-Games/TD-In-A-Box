import type { PublicStandaloneRecord } from '@/lib/standaloneMatchApi';
import './StandaloneViewerScore.css';

export default function StandaloneViewerScore({ record }: { record: PublicStandaloneRecord }) {
  const { data } = record;
  return <div className="standalone-viewer-score" aria-label="Match scoreboard" aria-live="polite">
    <div className="standalone-viewer-score__heading">
      <strong>MATCH{data.status === 'COMPLETED' ? ' · FINAL' : ''}</strong>
      <span>{data.gameType}</span>
    </div>
    <div className="standalone-viewer-score__players">
      {data.players.map((player, index) => <div key={index} className="standalone-viewer-score__player">
        <strong>{player.name}{data.winner === index ? ' · Winner' : ''}</strong>
        {player.comment && <span>{player.comment}</span>}
        <span>Race to {player.raceTo}{data.breaker === index ? ' · Break' : ''}</span>
        <b aria-label={`${player.name} score ${player.score}`}>{player.score}</b>
      </div>)}
    </div>
  </div>;
}
