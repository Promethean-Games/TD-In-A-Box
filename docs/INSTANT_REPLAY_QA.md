# Instant Replay and Local Highlight QA

## Automated checks completed

Run from `web`:

```powershell
npm test -- --run
npm run lint
npm run build:directors
npm run build:tdtv
npm run build:admin
```

Latest run: **84 web tests passed**, lint passed, and the Directors, TDTV, and
Admin production builds passed. Build output still reports a JavaScript chunk
larger than 500 kB. The project-wide `npx --no-install tsc --noEmit` check remains
blocked by existing type errors in unrelated app modules and tests; no diagnostics
were reported for `instantReplay.ts`, `localHighlightReel.ts`, or
`broadcastModeration.ts`.

The Android implementation agent reported a successful Android compile and five
unit tests. This environment has no Android Gradle wrapper or system Gradle
available to reproduce that run, and no physical Android device was available.

These are automated unit/build checks, not end-to-end media playback. No browser
or Android physical playback, distinct spectator session, screenshot capture, or
Supabase migration execution was performed.

## Runtime-gated capture matrix

There is no verified browser/OS matrix yet. The director detects codec support at
runtime and requires `MediaStreamTrackProcessor` plus WebCodecs `VideoEncoder`.
If the active camera has audio, `AudioEncoder` and a compatible pair are required.
Air Replay also requires `captureStream()` or Firefox's `mozCaptureStream()`.

| Output | Required encoding pair | Status |
|---|---|---|
| MP4 | H.264/AVC + AAC, or AVC video only | Capability-gated; no browser playback verification |
| WebM | VP9 + Opus, VP8 + Opus, or VP9/VP8 video only | Capability-gated; no browser playback verification |
| Trimmed file | Input decodable by Mediabunny and compatible output encoders | Container/duration validation is implemented; media playback not verified |
| Reel | MediaRecorder, canvas capture, AudioContext, and a supported MP4/WebM output type | Implemented; export and AV synchronization not verified |

## Director, spectator, and scoring procedure

Use separate browser profiles/devices and eligible Pro+ or Venue test accounts.
Record browser/OS/device, codec, resolution, frame rate, bitrate, output size,
measured memory, dropped frames, audio/video sync, latency, and errors.

| Test | Procedure | Expected result |
|---|---|---|
| Capability failure | Use a browser/device missing each required API or codec in turn | Replay actions report unavailable; live feed continues unchanged |
| Ring startup/limits | Broadcast beyond 30 seconds; inspect packet bytes and memory | Ring covers at most 30 seconds/32 MiB of encoded packets; document all additional media memory separately |
| Keyframes and capture | Capture partial buffer, then full 30-second buffer; repeat at least 20 cycles | Each saved capture parses and decodes from its beginning; no black/corrupt frame; live input continues buffering during aired replay |
| Presets and editor | Capture, choose 5/10/15/30 seconds, scrub, adjust both ends, pause, restart, and preview | Preview stays within the selected range; no tournament state changes |
| Air/return | Air at normal and 0.5x; return manually and let another clip end automatically | One relay switches to replay then the current live source; spectator pill follows playback without a second status pill |
| Historical scoreboard | Begin race-to-five at 4–4, record the winning shot, update live score to 5–4, then scrub, trim, slow, pause, restart, air, and return live | Replay/export shows 4–4 until the historical winning point, then 5–4; live score returns to 5–4; bracket/tournament state is never changed by replay controls |
| Join during replay | Join as a spectator while replay is already on air | Viewer receives the correct replay state and historical score and returns to live correctly |
| Reconnection | Interrupt network during live and replay; restore connectivity | No unintended auto-return after termination; normal eligible broadcast recovery is explicit |
| Trimmed export | Save a selected 10-second highlight and inspect/play it independently | Output duration is 10 seconds within the 250 ms code tolerance; audio/video remain synchronized; scoreboard history is burned into frames |
| Reel | Select multiple clips, reorder, remove, use both speeds and optional intro/champion, cancel, then export | Local landscape 16:9 video plays in sequence, reflects scores and chosen speed, reports progress, cancels cleanly, and is never uploaded |
| Cleanup/storage | Repeat captures, discard, save, reload, export, and delete | Temporary tracks, object URLs, encoder resources and temporary data are released; saved clips persist until explicitly deleted |
| Moderation | On staging only, exercise interrupt, terminate, channel suspend, director revoke, restores, active replay, new viewer, reconnection, and failed/expired admin authorization | Server publication/authorization guards reject restricted activity and protected audit records identify actor/action/reason; separately document that a database flag cannot forcibly stop an established P2P stream |

## Visual QA and acceptance status

The required red LIVE, gold INSTANT REPLAY (including rewind and 0.5x), gray
STANDBY, and blue UP NEXT styles are implemented in one spectator status pill.
Responsive positioning has not been visually exercised. Screenshots of these
states are **not available** because no browser session was run.

The SQL moderation migration has not been applied. Run the staging procedure in
`docs/TDTV_BROADCAST_MODERATION.md`; its read-only SQL verification checks
structure and grants but does not prove behavioral enforcement. No live database
was accessed.

## Known blockers

- Browser/device WebCodecs behavior, actual standalone playback, synchronization,
  thermal load, repeated-cycle stability, and the 4–4 to 5–4 historical playback
  scenario require real director and spectator devices.
- Total memory including decoded surfaces, encoders, buffers, and simultaneous
  temporary media is not measured by the ring's encoded-packet byte counter.
- Native Android replay is not connected to the camera sender and has no end-user
  controls or export parity.
- The peer-to-peer relay has no server-controlled media path. Database restrictions
  and compliant client polling cannot guarantee immediate termination of an
  already-established or modified-client stream.
- Reel testing with generated media and real browser audio playback is outstanding.
- Sponsor graphics and vertical 9:16 reels are not implemented.
