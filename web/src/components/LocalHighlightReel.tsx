import { useEffect, useMemo, useState } from 'react';
import {
  createLocalHighlightReel,
  estimateHighlightReelDurationMs,
  type HighlightReelSegment
} from '@/lib/localHighlightReel';
import type { SavedLocalHighlight } from '@/lib/localHighlights';

interface LocalHighlightReelProps {
  enabled: boolean;
  tournamentId: string;
  tournamentName: string;
  venue: string;
  date: string;
  highlights: SavedLocalHighlight[];
}

function formatDuration(durationMs: number): string {
  const totalSeconds = Math.ceil(durationMs / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

export default function LocalHighlightReel({
  enabled,
  tournamentId,
  tournamentName,
  venue,
  date,
  highlights
}: LocalHighlightReelProps) {
  const tournamentHighlights = useMemo(
    () => highlights.filter((highlight) => highlight.tournamentId === tournamentId),
    [highlights, tournamentId]
  );
  const [orderedHighlights, setOrderedHighlights] = useState<SavedLocalHighlight[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [playbackSpeeds, setPlaybackSpeeds] = useState<Record<string, 1 | 0.5>>({});
  const [includeIntroduction, setIncludeIntroduction] = useState(true);
  const [announceChampion, setAnnounceChampion] = useState(false);
  const [champion, setChampion] = useState('');
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [abortController, setAbortController] = useState<AbortController | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);

  useEffect(() => {
    setOrderedHighlights(tournamentHighlights);
    setSelectedIds(new Set(tournamentHighlights.map((highlight) => highlight.id)));
    setPlaybackSpeeds(Object.fromEntries(
      tournamentHighlights.map((highlight) => [highlight.id, highlight.playbackSpeed])
    ));
  }, [tournamentHighlights]);

  if (!enabled || tournamentHighlights.length === 0) return null;

  const segments: HighlightReelSegment[] = orderedHighlights
    .filter((highlight) => selectedIds.has(highlight.id))
    .map((highlight) => ({
      highlight,
      playbackSpeed: playbackSpeeds[highlight.id] ?? 1
    }));
  const durationMs = estimateHighlightReelDurationMs(segments, includeIntroduction);
  const estimatedBytes = Math.ceil(durationMs * 4_128_000 / 8_000);

  const moveHighlight = (targetId: string) => {
    if (!draggedId || draggedId === targetId) return;
    setOrderedHighlights((current) => {
      const sourceIndex = current.findIndex((highlight) => highlight.id === draggedId);
      const targetIndex = current.findIndex((highlight) => highlight.id === targetId);
      if (sourceIndex < 0 || targetIndex < 0) return current;
      const next = [...current];
      const [moved] = next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
    setDraggedId(null);
  };

  const handleExport = async () => {
    if (segments.length === 0 || exportProgress !== null) return;
    const controller = new AbortController();
    setAbortController(controller);
    setExportError(null);
    setExportProgress(0);
    try {
      const reel = await createLocalHighlightReel({
        segments,
        tournamentName,
        venue,
        date,
        champion: announceChampion ? champion.trim() : '',
        includeIntroduction,
        signal: controller.signal,
        onProgress: setExportProgress
      });
      const url = URL.createObjectURL(reel.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${tournamentName.replace(/[^\w.-]+/g, '-')}-highlights.${reel.mimeType.includes('mp4') ? 'mp4' : 'webm'}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Unable to export the local highlight reel.');
    } finally {
      setAbortController(null);
      setExportProgress(null);
    }
  };

  return (
    <section className="highlight-reel-builder" aria-label="Create tournament highlight reel">
      <strong>Create Highlight Reel</strong>
      <p className="replay-small-note">
        Select and reorder local clips. The 16:9 reel is rendered on this device and downloaded; nothing is uploaded.
      </p>
      <div className="replay-editor-actions">
        <button
          type="button"
          className="secondary-action"
          onClick={() => setSelectedIds(new Set(orderedHighlights.map((highlight) => highlight.id)))}
        >
          Select all
        </button>
        <button type="button" className="secondary-action" onClick={() => setSelectedIds(new Set())}>
          Clear selection
        </button>
      </div>
      <div className="highlight-reel-list">
        {orderedHighlights.map((highlight) => (
          <div
            className="highlight-reel-row"
            key={highlight.id}
            draggable={exportProgress === null}
            onDragStart={() => setDraggedId(highlight.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => moveHighlight(highlight.id)}
            onDragEnd={() => setDraggedId(null)}
          >
            <label>
              <input
                type="checkbox"
                checked={selectedIds.has(highlight.id)}
                onChange={(event) => setSelectedIds((current) => {
                  const next = new Set(current);
                  if (event.target.checked) next.add(highlight.id);
                  else next.delete(highlight.id);
                  return next;
                })}
              />
              <span>{highlight.title} · {(highlight.durationMs / 1000).toFixed(1)}s</span>
            </label>
            <select
              aria-label={`Playback speed for ${highlight.title}`}
              value={playbackSpeeds[highlight.id] ?? 1}
              onChange={(event) => setPlaybackSpeeds((current) => ({
                ...current,
                [highlight.id]: Number(event.target.value) === 0.5 ? 0.5 : 1
              }))}
            >
              <option value={1}>Normal</option>
              <option value={0.5}>0.5× slow motion</option>
            </select>
          </div>
        ))}
      </div>
      <label className="highlight-reel-option">
        <input
          type="checkbox"
          checked={includeIntroduction}
          onChange={(event) => setIncludeIntroduction(event.target.checked)}
        />
        Add TDTV introduction
      </label>
      <label className="highlight-reel-option">
        <input
          type="checkbox"
          checked={announceChampion}
          onChange={(event) => setAnnounceChampion(event.target.checked)}
        />
        Add champion announcement
      </label>
      {announceChampion && (
        <input
          aria-label="Tournament champion"
          value={champion}
          maxLength={100}
          onChange={(event) => setChampion(event.target.value)}
          placeholder="Champion name"
        />
      )}
      <p className="replay-small-note">
        Estimated {formatDuration(durationMs)} · about {(estimatedBytes / (1024 * 1024)).toFixed(1)} MiB · Landscape 16:9
      </p>
      {exportError && <p className="camera-status-error">{exportError}</p>}
      {exportProgress !== null ? (
        <div className="replay-editor-actions">
          <progress value={exportProgress} max={1} aria-label="Highlight reel export progress" />
          <button type="button" className="secondary-action" onClick={() => abortController?.abort()}>
            Cancel export
          </button>
        </div>
      ) : (
        <button type="button" className="primary-action" disabled={segments.length === 0} onClick={() => void handleExport()}>
          Export local reel
        </button>
      )}
    </section>
  );
}
