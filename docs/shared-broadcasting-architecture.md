# Shared broadcasting architecture

Phase 4B.1 is incomplete. STANDARD and STANDALONE_MATCH do not yet share one
authoritative broadcast lifecycle or a Broadcast Control Center.

Both director screens use `BroadcastPreviewStage` for the camera preview and
platform/TD logo overlay, and `requestLocalBroadcastMedia` for local browser
capture. They also call the existing `broadcastDirectory`, `liveRelay`,
`broadcastHostSession` and camera-presence services. Standalone matches now
use `TdLogoManager`, the same owner-scoped logo configuration as tournaments.
These shared pieces do not by themselves provide feature parity: the tournament
controller owns remote cameras, broadcast configuration and instant replay,
while the standalone controller owns its microphone controls and match scoring.
`useBroadcastController` now provides shared publication preparation,
heartbeat activation, standby, termination, and relay creation/closure to both
director screens. Its event union preserves the existing standard and standalone
publication contracts. These operations remain only a partial consolidation:
the tournament still owns its relay-reconciliation effect and camera/pairing
state, and the standalone panel owns its relay orchestration and media state.
The match page and panel currently instantiate separate controller hooks; their
in-flight operations are not mutually fenced. Termination and unmount do not
yet cancel every pending publication or camera request, and relay reconciliation
still requires migration before shared ownership can be claimed.

Future work must migrate those controllers into one persistent control center
with a typed event adapter. Keep match scoring and tournament progression in
their respective event layers; do not make score changes recreate media or
relay sessions. Replay must receive event-specific historical scoreboard data,
and must not substitute the live standalone score for a historical snapshot.

Server-authoritative host ownership remains outstanding. The existing relay
session identifier is exposed in directory data and is not a host secret.
An effective lease must atomically fence publication, status updates,
heartbeats and relay authorization, including legacy RPCs; it must retain
moderation and account for existing STANDARD clients and remote cameras.
Until that work is complete, separate tabs or devices can compete for a feed.
The existing standalone retry RPC prevents a duplicate publication but does not
provide exclusive host control.
