# Standalone match status

The director setup and scoring pages use the existing tournament Broadcast Hub.
The TDTV player displays standalone scoreboards, player introductions and
historical replay snapshots. Real end-to-end media transmission remains
unverified.

The tournament page now loads standalone snapshots, opens its existing camera
preparation controls, and embeds `StandaloneMatchScoreboard` with the
versioned standalone scoring API. Its Go Live action uses the existing
standalone publication path through the tournament broadcast controller.
The tournament engine now permits
initial generation of a standalone bracket only for a new two-player,
single-elimination event with one table, and assigns the resulting match to
table one. Starting and completing standalone events through the standard
engine remain blocked so standalone scoring cannot diverge.

The tournament page obtains its event and matchup from the standard tournament
store and bracket snapshot. The additive
`20261223050000_standalone_tournament_snapshots.sql` migration permits a
validated standalone snapshot to be saved through `save_director_tournament`.
New matches created on the setup page use that adapter and cache the
authoritative snapshot. When reopening, the tournament route retrieves the
owner-scoped snapshot; older standalone records without one are attached
through the adapter and the server projects their existing score. Do not remove
the shared Broadcast Hub and the existing publication workflow.

The public player fetches the match projection by broadcast ID, subscribes to
its allowlisted Realtime row, refetches on subscription and reconnection, and
periodically reconciles. Versions prevent older updates from replacing newer
scores, and changing channels clears the previous match. During replay the
player uses historical snapshots and hides scores when metadata is missing.

## Public scheduling

The `20261224010000_tdtv_event_schedule.sql` migration adds an explicit
owner-controlled Guide listing without publishing a broadcast, issuing a relay
session or reserving a channel. Existing events remain private until their
director opts in. Standalone setup offers this choice, and the Broadcast Hub
can schedule either event type. Scheduled match edits update the projection
from the authoritative match record; removing a listing requires confirmation.
Scheduling requires the existing TDTV entitlement, ownership and moderation
checks. The public RPC returns only approved event and player fields; payout,
comments and internal configuration are excluded.

The Guide polls the schedule every 15 seconds. A read-only directory wrapper
associates active broadcasts with explicitly public schedules by authoritative
tournament ID; broadcasts without a public schedule retain their existing
directory fields. It displays the viewer's local time zone and
offers event details without opening a player before a broadcast is available.
Unstarted listings expire 24 hours after their scheduled start; this fallback
is defined in the migration and can be changed there. Active broadcasts do not
expire under that rule. A cancelled listing disappears without deleting the
director's event. Broadcast termination and channel release remain governed by
the existing broadcast lifecycle.

## Director workflow

The dashboard links to `/match/new` and lists scheduled or in-progress matches.
Completed matches remain on the dashboard while their broadcast is active.
`/match/:id/edit` edits scheduled details; legacy management links redirect to
the tournament page for scoring and broadcast management.
Preparation requests browser camera and microphone access, allows device and
channel selection, previews video, and can mute the microphone. The relay is
not recreated by score changes or winner confirmation. An existing live
session is reused after refresh rather than issuing another go-live request;
the additive `20261223040000_standalone_broadcast_initiation.sql` RPC also
serializes standalone go-live retries and returns an existing live session;
the browser must reconnect its camera. A failed new relay is returned to
standby when possible. Two simultaneous browser tabs or devices are not
mutually excluded by this client and require further concurrency verification.
Both event types share the preview stage, platform-logo overlay, camera,
microphone and replay controls. See `docs/shared-broadcasting-architecture.md`
for broadcast lifecycle and operational limitations.
All scoring writes use the owner-scoped versioned RPC, and a stale version
reloads the authoritative record. Failed requests can be retried with the same
request ID while the page remains open. Request IDs for an uncertain operation
are held in memory: a refresh or navigation before resolution loses the retry
context; check the dashboard and authoritative score before attempting the
operation again. Durable recovery of uncertain submissions remains necessary.

`20261223030000_standalone_match_listing.sql` adds the authenticated,
entitlement-checked director listing RPC. It includes private details only for
the caller's own events; it is not a public projection.

## Database architecture

`20261223020000_standalone_matches.sql` adds the `event_type` discriminator to
`tournaments`, defaulting existing rows to `STANDARD`. An atomic creation RPC
inserts a real owner-scoped tournament and exactly one associated standalone
match, initially without a bracket, tournament players, or a tournament
snapshot. Deferred relationship checks and a primary key enforce the
one-to-one relationship. The snapshot migration allows the standard save RPC
to atomically create a standalone tournament and its one-match snapshot, or
attach a snapshot to an existing standalone record without discarding its
score. Existing records are not automatically rewritten.

For a new standalone save, the snapshot must contain exactly two local players,
one single-elimination matchup assigned to table one, and a
`standaloneDetails` object matching those players. The details are consumed by
the existing creation RPC and removed from the stored tournament snapshot.
`saveStandaloneTournamentSnapshot` in `tournamentSync.ts` exposes this contract
and returns the server's canonical snapshot and revision; callers must retain
the details until a save is confirmed and handle revision conflicts. The setup
page retains its prepared snapshot and details for retries while mounted.
Background sync uses the adapter for dirty standalone snapshots; a stale
revision becomes a conflict and cannot overwrite the match score.

The existing versioned match RPC remains authoritative for details, private
payout, scoring, and winner confirmation. A database trigger projects changes
into the tournament snapshot and local-player rows, advancing the normal
snapshot revision so stale saves conflict. After attachment, snapshot saves
cannot change scoring or details; use the existing match RPC instead. Snapshot
deletion of standalone events is not implemented. Standard tournament saves
continue through their original implementation.

The private match row contains validated details, payout, score, breaker,
history, status and version. Only its owner can retrieve or mutate that row
through security-definer functions; direct client table access is revoked.
Tournament RLS allows standard tournament mutations through existing paths,
but requires standalone mutations through the new RPCs. Existing tournament
player registration is rejected for standalone matches. Trusted administrators
retain tournament visibility and existing broadcast moderation capabilities.

`standalone_match_public` is a separate, explicitly allowlisted projection.
Its RLS exposes rows only while the matching owner's broadcast is published.
It contains no payout, scoring history, owner ID, or arbitrary match fields.
Only that projection is added to the Realtime publication. The public RPC
accepts a broadcast ID and enforces the same publication restriction. Actual
Supabase Realtime/PostgREST authorization still requires isolated-stack testing.

## RPC and client contract

`create_standalone_match` accepts a caller-generated tournament UUID, request
UUID and match details. `get_standalone_match` retrieves the owner copy.
`mutate_standalone_match` accepts a tournament UUID, request UUID, expected
version and one of `EDIT`, `SCORE`, `UNDO`, `BREAKER`, or `CONFIRM_WINNER`.
Mutations lock the match row and reject stale versions. Request IDs are stored
with their request and response, making identical retries idempotent and
rejecting reuse with different inputs. Clients must retain both IDs across
retries and refresh after version conflicts.

`get_standalone_match_history` returns the director's completed records with
available broadcast timestamps. `get_public_standalone_match` returns the
viewer-safe projection. `web/src/lib/standaloneMatchApi.ts` supplies typed,
validated adapters, schedule/go-live helpers using the existing publication
pipeline, and a subscription to the public projection. Fetch the public record
on subscription and after reconnection; a Realtime subscription alone does not
replay missed updates. Broadcast end uses the existing fenced
`update_tdtv_broadcast_session` flow via
`endTdtvBroadcast`; no separate broadcast engine or session is created.

Score corrections do not infer an earlier breaker. Undo restores the previous
score and breaker unless the breaker was manually changed afterward. A player
at their race target requires score correction or explicit winner confirmation.
Confirming marks the match and tournament complete but does not close a live
broadcast. The existing completion trigger still ends standard tournaments.
Standalone broadcast recovery uses the existing session; a completed match
cannot create a replacement session or start a new broadcast.

## Validation and release limitations

The database regression harness executes migrations in isolated PGlite; it is
not a Supabase stack and does not establish Realtime delivery, PostgREST,
production schema equivalence, or multi-device behavior. Its migrated-schema
fixture exercises standalone creation, the real go-live SQL, session retry,
camera presence, winner confirmation, and fenced broadcast termination.
Test the migration and
RLS against an isolated Supabase project, including concurrent sessions,
subscriber visibility, entitlement changes, moderation and cut-feed, scheduled
edits, winner confirmation, session recovery, Lobby and standard tournaments.

Existing legacy broadcast publication APIs accept tournament identifiers that
may not refer to a synchronized tournament. This migration blocks publishing
another director's **standalone** ID but deliberately does not enforce a
universal tournament foreign key: doing so would break legacy browser-local
standard tournament broadcasts. A compatible legacy synchronization/backfill
strategy is needed before claiming that every existing broadcast has a
verified tournament relationship.

For legacy standard events, retain historical broadcasts unchanged. An
authorized director should synchronize a verified existing local tournament
using the existing owner-scoped snapshot mechanism; any proposed backfill
must match a verified tournament ID and owner and be reviewed for collisions
before adding a relationship. Missing tournaments and ambiguous or mismatched
ownership must remain unresolved rather than being fabricated. Inventory and
validate those cases in an isolated copy before planning an additive
constraint; do not require a foreign key until all compatible writers and
historical data have been migrated. The standalone creation RPC already
creates its tournament and match atomically; production verification is still
required.

Camera availability now remains visible for a completed standalone match while
its broadcast is live. The future viewer must likewise avoid the existing
standard-tournament completion and chat-close paths. The current
replay metadata includes standalone scoreboard history. The `displayPayout` property in the earlier in-memory
rules model is ignored by the backend and must never be shown publicly.

## Deployment

Do not deploy the partial feature. After implementation and review, back up and
verify the target schema, apply pending migrations in timestamp order to an
isolated Supabase environment (including the existing camera-availability
migration before `20261223020000_standalone_matches.sql` and the director
listing migration `20261223030000_standalone_match_listing.sql` and the
standalone initiation migration `20261223040000_standalone_broadcast_initiation.sql` afterward),
then run database, RLS, Realtime and separate-device checks. Verify the director
handoff and viewer integration with actual media, resolve concurrent host and
uncertain-request recovery, and perform staging QA before requesting production authorization.
No remote migration, production secret, or deployment was changed in this phase.
# Permanent public event links

Opted-in events have a stable `/event/<tournament-id>` URL independent of
channel reservations. The allowlisted public-event RPC keeps concluded events
available after their Guide listing expires and suppresses private, cancelled,
deleted, ineligible, and moderated events. Standalone results include public
names, comments, race targets, scores, and the confirmed winner, never payout.
STANDARD tournament standings are not exposed because there is no existing
explicitly public standings projection.

The event page polls for publication/channel changes and embeds the existing
TDTV viewer for live events. The Cloudflare Pages Function emits initial
event-specific metadata; see `TDTV_DOMAIN_SETUP.md` for hosting, migration,
and environment dependencies. These changes have not been deployed.
