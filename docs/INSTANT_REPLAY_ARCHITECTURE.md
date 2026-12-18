# Instant Replay MVP Architecture

## Current implementation

The browser director page records the active outgoing camera `MediaStream` with `MediaRecorder` while a Pro+, Venue, or active verified Platform Admin account is live on a TDTV channel. The rolling window uses approximately one-second recorder timeslices and evicts old chunks when either its 30-second duration or 32 MiB memory limit is reached. The replay stream is never used as the recorder input, so airing a replay does not recursively record itself.

Capture creates a temporary local `Blob` and pairs it with timestamped tournament, match, player, score, table, round, race-to, and match-state snapshots. Timestamps use the browser's monotonic clock for media-window alignment. The viewer receives the current presentation state through the existing Supabase Realtime signaling channel; historical player and score values replace the live overlay during replay. A five-second host heartbeat and a 15-second viewer timeout recover the presentation label if signaling becomes stale.

To air a replay, the director page captures the replay video element as a `MediaStream` and calls the existing relay's `RTCRtpSender.replaceTrack` path. It does not publish a second channel, restart the broadcast, or upload video. When playback ends or the director returns to live, the relay switches back to the original live camera stream.

Explicitly saved highlights are stored in browser IndexedDB, keyed by the signed-in account ID. They remain local to the browser profile and are not deleted when the broadcast or tournament ends. Export downloads the stored source recording. Browser storage can be evicted by the browser or device, and changing browsers or devices does not move highlights.

## Entitlement and data boundaries

Replay capture and airing use the centralized `broadcast.instant_replay` entitlement. Slow motion uses `broadcast.replay_slow_motion`. The Pro+/Venue policy is documented in `docs/ENTITLEMENTS.md` and covered by subscription tests. Replays are presentation-only: no replay code writes tournament, bracket, player, or match state.

No Supabase video tables, object storage, or recording upload path are used. Existing broadcast signaling is the only replay-related network transport.

## Browser capability requirements

Capture requires `MediaRecorder` and a supported WebM/MP4 MIME type. Airing additionally requires `HTMLMediaElement.captureStream` (or its Firefox-prefixed equivalent). Unsupported APIs disable or report the affected action without replacing or stopping the live broadcast.

The MVP uses browser `MediaRecorder`, which encodes the director's active stream. It does not reuse encoded WebRTC packets. Browser codecs, keyframe cadence, audio capture, storage quotas, and thermal/battery behavior vary by device; a production rollout needs device/browser testing.

## Known scope limits

- Replay is implemented in the browser director and TDTV viewer. Native Android recording, replay controls, and Android-scoped highlight storage are not implemented.
- The replay editor controls the playback/air range, but Save Clip and Export retain the full captured source blob; they do not produce a newly trimmed media file.
- The existing tournament scoreboard is the metadata source. It contains the same player/win values currently rendered by the web broadcast; turn, inning, shot clock, and similar match-state fields are not present in the current tournament model.
- Slow motion uses HTML media playback-rate behavior. Audio pitch/time-stretch behavior is browser-dependent and has no separate director setting.
- Highlight reel compilation, introductions/results/sponsor cards, vertical exports, and native sharing are not implemented.
- The relay is peer-to-peer. A director-side or network interruption can stop new replay state messages, but this MVP adds no server-authoritative moderation command capable of forcibly terminating every established peer stream.
- `MediaRecorder` timeslices are browser-defined encoded chunks, not guaranteed independently decodable, keyframe-aligned segments. Chunk concatenation after eviction may fail on some browser/codec combinations; this MVP does not include a demuxer/muxer or keyframe index.
