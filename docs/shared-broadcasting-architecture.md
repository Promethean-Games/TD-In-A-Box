# Shared broadcasting architecture

Phase 4B is incomplete. STANDARD and STANDALONE_MATCH still have separate
controllers and do not yet share a Broadcast Control Center.

Both director screens use `BroadcastPreviewStage` for the camera preview and
platform/TD logo overlay, and `requestLocalBroadcastMedia` for local browser
capture. They also call the existing `broadcastDirectory`, `liveRelay`,
`broadcastHostSession` and camera-presence services. Standalone matches now
use `TdLogoManager`, the same owner-scoped logo configuration as tournaments.
These shared pieces do not by themselves provide feature parity: the tournament
controller owns remote cameras, broadcast configuration and instant replay,
while the standalone controller owns its microphone controls and match scoring.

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
