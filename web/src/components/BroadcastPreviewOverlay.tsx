import type { BroadcastOverlayFrame } from '@/lib/broadcast';
import BroadcastLowerThird from './BroadcastLowerThird';
import BroadcastPlatformLogos from './BroadcastPlatformLogos';
import './BroadcastPreviewOverlay.css';

export default function BroadcastPreviewOverlay({ frame }: { frame: BroadcastOverlayFrame | null }) {
  return (
    <>
      <BroadcastPlatformLogos />
      {frame?.kind === 'RACE' ? (
        <div className="broadcast-preview-overlay broadcast-preview-overlay--lower-third" aria-live="polite">
          <BroadcastLowerThird frame={frame} />
        </div>
      ) : frame ? (
        <div className="broadcast-preview-overlay" aria-live="polite">
          {frame.logoDataUrl ? (
            <div className="broadcast-preview-overlay__logo">
              <img src={frame.logoDataUrl} alt={`${frame.title} logo`} />
            </div>
          ) : null}
          <strong>{frame.title}</strong>
          {frame.players ? (
            <div className="broadcast-preview-overlay__players">
              {frame.players.map((player, index) => (
                <div key={`${frame.id}-${player.id || index}`}>
                  <span>{player.name}</span>
                  {frame.showScores ? <b>{player.score}</b> : null}
                </div>
              ))}
            </div>
          ) : null}
          <span>{frame.subtitle}</span>
          {frame.caption ? <small>{frame.caption}</small> : null}
        </div>
      ) : null}
    </>
  );
}
