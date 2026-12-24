import type { RefObject } from 'react';
import type { BroadcastOverlayFrame } from '@/lib/broadcast';
import type { TdBroadcastLogos } from '@/lib/tdBroadcastLogos';
import BroadcastPreviewOverlay from '@/components/BroadcastPreviewOverlay';
import PlayerIntroduction from '@/components/PlayerIntroduction';
import StandaloneViewerScore from '@/components/StandaloneViewerScore';
import type { PublicStandaloneRecord } from '@/lib/standaloneMatchApi';
import type { PlayerIntroduction as Introduction } from '@/lib/playerIntroduction';
import type { ReplayStandaloneScore } from '@/lib/instantReplay';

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
  standalone?: PublicStandaloneRecord | null;
  standaloneMode?: boolean;
  isReplay?: boolean;
  replayScore?: ReplayStandaloneScore | null;
}

export default function BroadcastPreviewStage({
  videoRef, stageRef, videoActive, emptyTitle, emptyDetail, frame, tdLogos,
  onVideoActiveChange, intro, standalone, standaloneMode, isReplay, replayScore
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
      <BroadcastPreviewOverlay frame={videoActive && !standaloneMode ? frame : null} tdLogos={tdLogos} />
      {standaloneMode ? (
        isReplay ? replayScore ? <StandaloneViewerScore snapshot={replayScore} /> : null
          : intro && intro.expiresAt > Date.now() ? <PlayerIntroduction intro={intro} />
            : standalone ? <StandaloneViewerScore record={standalone} /> : null
      ) : !standaloneMode ? <PlayerIntroduction intro={intro ?? null} /> : null}
    </div>
  );
}
