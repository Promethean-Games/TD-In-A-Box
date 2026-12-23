# Standalone match work: implementation status

This is a partial implementation, not a deployable broadcasting feature. The
standalone match rules in `web/src/lib/standaloneMatch.ts` do not yet have a
user interface, persistence, or a connection to TDTV. No migration is included.

## Rules implemented

The standalone model accepts two manually named players with independent race
targets from 1 through 11 and optional comments of up to 40 characters. It
validates required match details, supplies a default title, and tracks scores
and the opening and current breaker. A recorded rack selects the next breaker
according to winner, loser, or alternate breaks. A score correction does not
infer a historical break; a director can override it. Undo restores the previous
score and breaker unless the breaker was manually changed after the scoring
action. Reaching a target creates a pending winner; confirmation is separate
from broadcast lifecycle.

These are client-side rules only and are not an authorization or data-integrity
boundary. Payout is stored in the in-memory details model but must not be sent
to a public API, realtime topic, or viewer when hidden.

## Architecture and deployment work still required

The existing TDTV broadcast table and publication APIs require a tournament
identifier. Live relay authorization, moderation, comments, presence, the guide,
and broadcast ownership are built around those publications. A standalone
implementation needs an independent event relationship and one broadcast per
match while preserving the existing tournament contract. It must use the
existing entitlement, channel exclusion, session fencing, heartbeat, recovery,
and moderation checks. Public reads and realtime payloads need a separately
enforced payout-safe projection, not client-side hiding.

The director workflow, authenticated persistence, scoring controls, match
history, guide, lower third, replay metadata and historical overlay are not
implemented. Database migrations must be developed and tested in an isolated
environment before any production rollout. No remote migrations or deployment
were performed for this work.

## QA required before release

In addition to the pure rule tests, verify owner and administrator authorization,
anonymous and realtime payout privacy, entitlement enforcement, channel
conflicts, moderation and cut-feed, interrupted broadcast recovery, historical
replay overlays, separate director/viewer devices, and mobile and desktop
layouts against an isolated Supabase environment. Run the existing tournament
regression suite and all portal builds. Production deployment requires a
reviewed migration and coordinated backend and portal release only after those
checks pass and deployment is explicitly authorized.
