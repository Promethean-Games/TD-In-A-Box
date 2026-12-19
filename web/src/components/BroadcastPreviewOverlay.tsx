import type { BroadcastOverlayFrame } from '@/lib/broadcast';
import BroadcastLowerThird from './BroadcastLowerThird';
import BroadcastPlatformLogos from './BroadcastPlatformLogos';
import TdBroadcastLogos from './TdBroadcastLogos';
import type { TdBroadcastLogos as TdLogos } from '@/lib/tdBroadcastLogos';
import './BroadcastPreviewOverlay.css';

export default function BroadcastPreviewOverlay({ frame, tdLogos = null }: { frame: BroadcastOverlayFrame | null; tdLogos?: TdLogos | null }) {
  return (
    <>
      <BroadcastPlatformLogos />
      <TdBroadcastLogos logos={tdLogos} />
      {frame?.kind === 'RACE' ? (
        <div className={`broadcast-preview-overlay broadcast-preview-overlay--lower-third ${tdLogos?.bottom_right_path ? 'broadcast-preview-overlay--with-td-logo' : ''}`} aria-live="polite">
          <BroadcastLowerThird frame={frame} />
        </div>
      ) : frame ? (
        <div className={`broadcast-preview-overlay ${tdLogos?.bottom_right_path ? 'broadcast-preview-overlay--with-td-logo' : ''}`} aria-live="polite">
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
