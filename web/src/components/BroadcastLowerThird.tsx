import type { BroadcastOverlayFrame } from '@/lib/broadcast';
import './BroadcastLowerThird.css';

interface BroadcastLowerThirdProps {
  frame: BroadcastOverlayFrame;
}

const COLOR_PAIRS = [
  ['red', 'blue'],
  ['blue', 'green'],
  ['gray', 'red'],
  ['green', 'gray']
] as const;

function getColorPair(frame: BroadcastOverlayFrame): (typeof COLOR_PAIRS)[number] {
  const identity = frame.players?.map((player) => player.id || player.name).join('|') ?? frame.id;
  const hash = Array.from(identity).reduce((value, character) => value + character.charCodeAt(0), 0);
  return COLOR_PAIRS[hash % COLOR_PAIRS.length];
}

export default function BroadcastLowerThird({ frame }: BroadcastLowerThirdProps) {
  const players = frame.players ?? [];
  const colorPair = getColorPair(frame);

  return (
    <div className="broadcast-lower-third" aria-label={`${frame.title}: ${players.map((player) => player.name).join(' versus ')}`}>
      {frame.title ? <div className="broadcast-lower-third__round">{frame.title}</div> : null}
      <div className="broadcast-lower-third__match">
        {players.slice(0, 2).map((player, index) => (
          <div
            key={`${player.id || player.name}-${index}`}
            className={`broadcast-lower-third__player broadcast-lower-third__player--${colorPair[index]}`}
          >
            <strong>{player.name}</strong>
            {frame.showScores ? <span>{player.score}</span> : null}
          </div>
        ))}
        <div className="broadcast-lower-third__center" aria-hidden="true" />
      </div>
    </div>
  );
}
