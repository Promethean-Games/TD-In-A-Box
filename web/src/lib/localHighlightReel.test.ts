import { describe, expect, it } from 'vitest';
import type { SavedLocalHighlight } from '@/lib/localHighlights';
import { estimateHighlightReelDurationMs, type HighlightReelSegment } from './localHighlightReel';

const highlight: SavedLocalHighlight = {
  id: 'highlight-1',
  ownerId: 'owner-1',
  title: 'Final rack',
  savedAt: '2026-12-18T00:00:00.000Z',
  tournamentId: 'tournament-1',
  tournamentName: 'Friday Open',
  matchId: 'match-1',
  players: [
    { id: 'a', name: 'Player A', score: 5 },
    { id: 'b', name: 'Player B', score: 4 }
  ],
  capturedAt: '2026-12-18T00:00:00.000Z',
  durationMs: 1_000,
  selectedStartMs: 0,
  selectedEndMs: 1_000,
  playbackSpeed: 1,
  initialMetadata: null,
  snapshots: [],
  mimeType: 'video/webm',
  blob: new Blob(['media'], { type: 'video/webm' })
};

describe('local highlight reel estimates', () => {
  it('includes intro and outro cards and accounts for per-clip slow motion', () => {
    const segments: HighlightReelSegment[] = [
      { highlight, playbackSpeed: 0.5 },
      { highlight: { ...highlight, id: 'highlight-2' }, playbackSpeed: 1 }
    ];

    expect(estimateHighlightReelDurationMs(segments, true)).toBe(7_000);
    expect(estimateHighlightReelDurationMs(segments, false)).toBe(5_000);
  });
});
