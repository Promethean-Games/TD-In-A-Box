import type { PublicStandaloneRecord } from '@/lib/standaloneMatchApi';
import type { ReplayStandaloneScore } from '@/lib/instantReplay';
import { Trophy } from 'lucide-react';
import './PlayerIntroduction.css';
import './StandaloneViewerScore.css';

export default function StandaloneViewerScore(props: { record: PublicStandaloneRecord } | { snapshot: ReplayStandaloneScore }) {
  const data = 'record' in props ? props.record.data : props.snapshot;
  const isFinal = data.status === 'COMPLETED';
  const [first, second] = data.players;
  const race = first.raceTo === second.raceTo ? `${first.raceTo}` : `${first.raceTo}/${second.raceTo}`;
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
        <span className="standalone-viewer-score__comment" title={typeof player.comment === 'string' ? player.comment : undefined}>
          {typeof player.comment === 'string' ? player.comment : ''}
        </span>
      </div>
    </div>).reduce<React.ReactNode[]>((nodes, item, index) => {
      if (index === 1) nodes.push(<div className="standalone-viewer-score__middle" key="game">
        <b className="standalone-viewer-score__number" aria-label={`${first.name} score ${first.score}`}>{first.score}</b>
        <div className="standalone-lower-third__center">
          <strong className="standalone-viewer-score__race">Race to {race}</strong>
          {isFinal && <b className="standalone-viewer-score__final">FINAL</b>}
          <span title={data.gameType}>{data.gameType}</span>
        </div>
        <b className="standalone-viewer-score__number" aria-label={`${second.name} score ${second.score}`}>{second.score}</b>
      </div>);
      nodes.push(item);
      return nodes;
    }, [])}
  </section>;
}
