import type { BroadcastOverlayFrame } from '@/lib/broadcast';
import type { ReactNode } from 'react';
import './BroadcastLowerThird.css';

interface BroadcastLowerThirdProps {
  frame: BroadcastOverlayFrame;
  status?: ReactNode;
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

export default function BroadcastLowerThird({ frame, status }: BroadcastLowerThirdProps) {
  const players = frame.players ?? [];
  const colorPair = getColorPair(frame);
  const matchupPending = players.length < 2 ||
    players.every((player) => !player.id && player.name === 'Open table');

  return (
    <div className="broadcast-lower-third">
      {frame.matchLabel || status ? (
        <div className="broadcast-lower-third__header">
          {frame.matchLabel ? <span className="broadcast-lower-third__match-label">{frame.matchLabel}</span> : <span />}
          {status}
        </div>
      ) : null}
      {matchupPending ? (
        <div className="broadcast-lower-third__pending">Matchup pending</div>
      ) : (
        <div className="broadcast-lower-third__match">
          {players.slice(0, 2).map((player, index) => (
            <div
              key={`${player.id || player.name}-${index}`}
              className={`broadcast-lower-third__player broadcast-lower-third__player--${colorPair[index]}`}
            >
              <strong>{player.name}</strong>
            </div>
          ))}
          <div className="broadcast-lower-third__center">
            {frame.raceTo != null ? <><span>Race to</span><strong>{frame.raceTo}</strong></> : null}
          </div>
        </div>
      )}
    </div>
  );
}
