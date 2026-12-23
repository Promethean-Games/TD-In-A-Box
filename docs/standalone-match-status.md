# Standalone match status

Phase 2 provides database persistence and a TypeScript data access layer. The
director setup and scoring interface, TDTV Guide and player presentation,
introduction graphic, and replay integration are not implemented. This feature
is not yet ready for production.

## Database architecture

`20261223020000_standalone_matches.sql` adds the `event_type` discriminator to
`tournaments`, defaulting existing rows to `STANDARD`. An atomic creation RPC
inserts a real owner-scoped tournament and exactly one associated standalone
match, without a bracket, tournament players, or a tournament snapshot.
Deferred relationship checks and a primary key enforce the one-to-one
relationship. Standard tournament snapshot synchronization remains unchanged;
standalone records are accessed through their dedicated RPCs instead.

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
validated adapters and a subscription to the public projection. Broadcast end
uses the existing fenced `update_tdtv_broadcast_session` flow via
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
production schema equivalence, or multi-device behavior. Test the migration and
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

Camera availability now remains visible for a completed standalone match while
its broadcast is live. The future viewer and director UI must likewise avoid
the existing standard-tournament completion and chat-close paths. The current
replay metadata uses tournament win counts and does not yet include standalone
scoreboard history. The `displayPayout` property in the earlier in-memory
rules model is ignored by the backend and must never be shown publicly.

## Deployment

Do not deploy the partial feature. After implementation and review, back up and
verify the target schema, apply pending migrations in timestamp order to an
isolated Supabase environment (including the existing camera-availability
migration before `20261223020000_standalone_matches.sql`), then run database,
RLS, Realtime and separate-device checks. Complete the director/viewer
integration and staging QA before requesting production authorization. No
remote migration, production secret, or deployment was changed in this phase.
