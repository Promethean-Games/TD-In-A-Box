# Instant Replay and Local Highlights

## Browser capture and playback

The director captures the outgoing camera stream independently of the broadcast
relay. Capture uses `MediaStreamTrackProcessor` and WebCodecs video/audio encoders.
Encoded packets, decoder configuration, presentation timestamps, and historical
score snapshots are retained in a rolling window. Eviction is keyframe-aware; a
clip starts only at a retained video keyframe. Mediabunny writes a standalone MP4
or WebM container and parses the result before the clip is offered for playback.
Air Replay is a separate action and replaces tracks on the existing peer relay;
the replay is never fed back into the rolling buffer.

The ring retains up to 30 seconds and 32 MiB of encoded packets. A temporary
captured clip is also limited to 32 MiB. These limits do not measure total process
memory: encoder queues, decoded frames, container muxing, the temporary output
Blob, and browser media-element memory add overhead. Total memory, thermals, and
long-broadcast growth have not been measured on target devices.

Replay controls provide private director preview, 5/10/15/30-second trim presets,
scrubbing, adjustable start/end points, normal or 0.5x playback, pause/restart,
Air Replay, return to live, save, and discard. Return to live is available as a
manual action and is triggered when the selected replay range ends. Saving
transcodes only the selected interval, burns the historical scoreboard into the
export, validates the output container and decodability, and rejects duration
error greater than 250 ms. Saved clips are downloaded as a locally processed
media file and stored in IndexedDB for the signed-in account on that browser.

## Runtime-gated browser and codec matrix

There is no fixed browser-version allowlist. Capture checks runtime APIs and
encoder capabilities because support varies by OS, device, and hardware:

| Media | Runtime-gated encoding path |
|---|---|
| Video with audio | H.264/AVC + AAC in MP4; VP9 + Opus or VP8 + Opus in WebM |
| Video without audio | H.264/AVC in MP4; VP9 or VP8 in WebM |
| Capture APIs | `MediaStreamTrackProcessor`, `VideoEncoder`; additionally `AudioEncoder` when the camera has audio |
| Air Replay | `HTMLMediaElement.captureStream()` or Firefox's `mozCaptureStream()`, plus the existing WebRTC relay |
| Trim/export | Mediabunny-readable input, decodable video, and a compatible local output encoder |

The runtime tests do not establish a supported browser/OS matrix. No real browser
codec, Air Replay, audio-sync, or exported-file playback matrix has been verified.
Unsupported encoder/API combinations fail closed without switching the live feed.

## Historical scoreboard and spectator state

Replay snapshots use media presentation timestamps and contain the current
tournament, match, player, score, table, round, race-to, and match-status metadata.
The director's preview metadata follows the playhead. The spectator overlay and
saved-file scoreboard use the snapshot active at that media time; neither writes
tournament or match state. Returning live restores the current publication data.
The present tournament model does not provide inning, shot clock, or comparable
per-shot game-state fields.

The spectator surface has one status pill: red LIVE, gold INSTANT REPLAY (with
rewind icon, and 0.5x when applicable), gray STANDBY, or blue UP NEXT. Replay
presentation metadata uses the existing Supabase Realtime signaling channel; it
is not an authoritative media transport. Responsive styling is implemented, but
screenshots and actual spectator playback synchronization remain unverified.

## Local highlight reels

At tournament completion, eligible users with saved highlights for that
tournament can select clips, select all, remove clips from the selection, reorder
them by drag-and-drop, and choose normal or 0.5x playback per clip. The local
16:9 export can include a TDTV introduction with tournament title, venue/date and
an optional champion card, historical scoreboard overlays, and a WatchTDTV.com
outro.
The browser records one continuous canvas/audio session, not independently
concatenated recorder chunks. The output is limited to 256 MiB, validated locally,
and downloaded without upload. Vertical export and sponsor graphics are not
implemented. Reel playback, audio synchronization, cancellation, output size,
and thermals have not been verified in a real browser.

## Entitlements, privacy, and moderation

Replay and local-highlight access uses the centralized entitlements documented in
`docs/ENTITLEMENTS.md`: Pro+ and Venue, plus eligible trusted Platform Admin
access; Basic and Pro do not receive these features. Saved highlights stay in
browser-local IndexedDB. Browser storage eviction is possible. No cloud video
storage or automatic upload is used.

The incremental server moderation migration is
`supabase/migrations/20261218010000_tdtv_broadcast_moderation.sql`; apply it only
after review and staging. Its SQL authorization checks the existing trusted,
active, verified Platform Admin path. A compliant web host revalidates
publication authorization before relay setup, after subscription, before new
viewers and source changes, and periodically while active. It closes local peer
connections when authorization is denied. Migration, rollback, and read-only
verification instructions are in `docs/TDTV_BROADCAST_MODERATION.md`.

**The current signaling/WebRTC architecture cannot guarantee termination of an
already-established peer-to-peer media connection.** A suspended or modified
client can ignore polling, retain media references, or use another path. The
database restrictions prevent compliant re-publication; they are not a media
kill switch. Guaranteed enforcement requires authenticated server-controlled
media ingress/egress (such as an SFU), revocable short-lived credentials, and no
direct or alternate media path.

## Android and verification state

Android replay currently consists of bounded-buffer, local-storage, and unit-test
foundations. It is not connected to the camera sender and has no user-facing
capture, preview, Air Replay, historical scoreboard, trim/export, or reel controls.
The experimental encoder was intentionally not attached because its live-feed
stability and entitlement identity have not been verified.

Automated tests and production builds are not end-to-end media verification.
Browser/device playback, director/spectator sessions, scoreboard playback,
repeated replay cycles, network recovery, actual moderation effects, memory and
frame metrics, screenshots, and a connected Android-device run remain outstanding.
