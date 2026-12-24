import type { RefObject } from 'react';
import type { BroadcastOverlayFrame } from '@/lib/broadcast';
import type { TdBroadcastLogos } from '@/lib/tdBroadcastLogos';
import BroadcastPreviewOverlay from '@/components/BroadcastPreviewOverlay';
import PlayerIntroduction from '@/components/PlayerIntroduction';
import type { PlayerIntroduction as Introduction } from '@/lib/playerIntroduction';

interface Props {
  videoRef: RefObject<HTMLVideoElement>;
  stageRef?: RefObject<HTMLDivElement>;
  videoActive: boolean;
  emptyTitle: string;
  emptyDetail: string;
  frame: BroadcastOverlayFrame | null;
  tdLogos?: TdBroadcastLogos | null;
  onVideoActiveChange?: (active: boolean) => void;
  intro?: Introduction | null;
}

export default function BroadcastPreviewStage({
  videoRef, stageRef, videoActive, emptyTitle, emptyDetail, frame, tdLogos,
  onVideoActiveChange, intro
}: Props) {
  return (
    <div className={`broadcast-preview-stage ${!videoActive ? 'broadcast-preview-stage--empty' : ''}`} ref={stageRef}>
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        aria-label="Camera preview"
        onPlaying={() => onVideoActiveChange?.(true)}
        onWaiting={() => onVideoActiveChange?.(false)}
        onPause={() => onVideoActiveChange?.(false)}
        onEnded={() => onVideoActiveChange?.(false)}
        onError={() => onVideoActiveChange?.(false)}
      />
      {!videoActive && <div className="broadcast-preview-empty">
        <strong>{emptyTitle}</strong>
        <span>{emptyDetail}</span>
      </div>}
      <BroadcastPreviewOverlay frame={videoActive ? frame : null} tdLogos={tdLogos} />
      <PlayerIntroduction intro={intro ?? null} />
    </div>
  );
}
