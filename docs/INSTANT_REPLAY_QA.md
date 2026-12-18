# Instant Replay QA

## Automated coverage

`web/src/lib/instantReplay.test.ts` exercises bounded-window eviction, partial capture, historical metadata snapshots, and oversized segment handling. `web/src/lib/subscription.test.ts` verifies Basic/Pro exclusions and Pro+/Venue/internal access for replay and local-highlight entitlements.

Run the focused checks from `web`:

```powershell
npm run test -- --run src/lib/instantReplay.test.ts src/lib/subscription.test.ts
npm run lint
npm run build:directors
npm run build:tdtv
```

## Manual browser matrix

Run on every supported desktop/mobile browser and codec combination. Use an active Pro+ or Venue account and a published live channel.

| Area | Procedure | Expected result |
|---|---|---|
| Buffer startup | Go live and observe the buffer indicator for 30 seconds | Available duration increases from zero and caps at 30 seconds; unsupported recording capability is stated |
| Partial capture | Capture after 5 seconds | A short local preview opens and the live camera remains active |
| Full capture | Capture after 30 seconds or longer | A replay editor opens with capture time, tournament/match/player metadata and the available clip range |
| Repeated capture | Tap Capture repeatedly in quick succession | Only one capture is created per accepted tap window |
| Preview edit | Scrub, pause, restart, set 5/10/15/30 seconds, and adjust both trim controls | Preview remains within the selected range; the editor reports selected and on-air duration |
| Live preservation | Capture and preview during live play | Live viewers remain connected and continue receiving live media |
| Air/return | Air at normal and half speed, then use Return to Live and let a replay reach its end | Existing relay switches to replay and back to the current live source; LIVE state is restored |
| Historical scoreboard | Change entrants/scores during a recording, then scrub through the replay | Replay presentation shows the snapshot at the replay timestamp; returning live restores the current channel values |
| Mid-replay join | Join the channel while a replay is airing | Viewer receives the current replay presentation state and historical overlay |
| Stale signaling | Stop replay state heartbeats while the viewer remains open | The viewer expires the replay indicator after 15 seconds |
| Local highlight | Save, reload, preview, rename, export, and delete a highlight | Highlight survives reload in the same browser profile, is account-scoped, and deletion requires confirmation |
| Entitlements | Repeat with Basic/Pro and a Pro+ account after access expires | Replay actions remain unavailable without an active entitlement; existing local exports remain on device |
| Shutdown | Return to standby with an unsaved captured replay | The director is asked before the unsaved temporary capture is discarded |
| Resource limits | Run a long broadcast and inspect memory/storage, track state, and browser console | Buffer remains bounded and temporary media URLs/tracks are released on discard or page teardown |

Record browser version, OS/device, codec, source resolution, frame rate, buffer bytes, dropped frames, audio/video sync, and relay transition/recovery observations with each run. Automated builds do not validate device thermals, codec keyframes, actual broadcast audio, or peer-to-peer behavior under network loss.
