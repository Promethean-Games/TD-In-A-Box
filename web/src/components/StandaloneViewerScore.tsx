import type { PublicStandaloneRecord } from '@/lib/standaloneMatchApi';
import type { ReplayStandaloneScore } from '@/lib/instantReplay';
import { Trophy } from 'lucide-react';
import './PlayerIntroduction.css';
import './StandaloneViewerScore.css';

export default function StandaloneViewerScore(props: { record: PublicStandaloneRecord } | { snapshot: ReplayStandaloneScore }) {
  const data = 'record' in props ? props.record.data : props.snapshot;
  const isFinal = data.status === 'COMPLETED';
  return <section className="standalone-lower-third standalone-viewer-score" aria-label="Match scoreboard" aria-live="polite">
    {data.players.map((player, index) => <div key={index} className={`standalone-lower-third__player standalone-lower-third__player--${index + 1}`}>
      <div className="standalone-viewer-score__identity">
        <div className="standalone-viewer-score__name">
          <strong className={isFinal && data.winner === index ? 'standalone-viewer-score__winner' : undefined} title={player.name}>{player.name}</strong>
          {isFinal && data.winner === index
            ? <Trophy className="standalone-viewer-score__trophy" role="img" aria-label={`${player.name} winner`} />
            : !isFinal && data.breaker === index
              ? <i className="standalone-viewer-score__cue-ball" role="img" aria-label={`${player.name} is breaking`} /> : null}
        </div>
        <span>Race to {player.raceTo}</span>
      </div>
      <b className="standalone-viewer-score__number" aria-label={`${player.name} score ${player.score}`}>{player.score}</b>
    </div>).reduce<React.ReactNode[]>((nodes, item, index) => {
      if (index === 1) nodes.push(<div className="standalone-lower-third__center" key="game">
        <b className={!isFinal ? 'standalone-viewer-score__final-placeholder' : undefined} aria-hidden={!isFinal}>FINAL</b><span>{data.gameType}</span>
      </div>);
      nodes.push(item);
      return nodes;
    }, [])}
  </section>;
}
