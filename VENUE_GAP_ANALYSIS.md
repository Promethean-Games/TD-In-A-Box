# Venue Management Portal — architecture and gap analysis

**Audit date:** 2026-12-26. **Original audit scope:** repository analysis and planning only. The later read-only production verification below is separately identified.

**Account model update:** A Venue is a business entity that owns its subscription, channel and resources. A Venue Manager is an individual authorized to manage that venue; there is no separate Venue Owner role. Visitors, TDs and Venue Managers may overlap on one authenticated user ID, while platform administration remains a separate internal authorization mechanism. The visitor profile and TD registration remain independent. Existing individual `owner_id` columns described below are legacy resource ownership, not a proposed Venue Owner role.

**Administrative directory verification (2026-12-26):** Production catalog reads confirm the lobby singleton, three seeded slides, `admin_save_tdtv_lobby`, the visitor profile table and the four visitor/account RPCs. Lobby read grants and visitor profile owner-only RLS were present; the privileged RPC bodies matched their current migration files. Neither migration version was present in the production migration ledger at verification. These observations do not establish that the ledger may safely be repaired or that the entire database matches the repository.

The applied visitor migration adds a broadcast insert/update guard reserving zero channel numbers, while the existing broadcast table and publication function still default an omitted number to `00`. A legacy client that omits its number will therefore be rejected; the current web broadcaster selects a nonzero channel. Production contained no zero-number broadcast rows at the time checked, but real-client behavior was not tested. Do not edit or replay the already-applied migration: review affected clients and plan a separate forward-only compatibility fix if required. Production `publish_tdtv_broadcast`, `go_live_tdtv_broadcast`, `update_tdtv_broadcast_session` and `admin_assign_tdtv_broadcast` definitions match the available December 24 catalog. The two completion-trigger function bodies match the standalone migration; an immediately pre-reconciliation snapshot was unavailable to prove their unchanged history.

## 1. Executive summary

The platform has meaningful building blocks: a small `venues` table, a user-level Venue tier and 128-player limit, user authentication, tournament and standalone-match workflows, shared broadcast controls, a TDTV directory/Guide, director logo storage, local instant replay, and Stripe subscription reconciliation. These do **not** amount to a venue-owned, multi-user workspace. Most durable authorization and content are keyed to an individual `auth.users` account, not to a venue.

The highest-risk dependency is **server-authoritative venue ownership, membership and resource-scoped entitlements**, including the migration of all owner-dependent RPCs, projections, policies, and client sync paths. A director must gain venue rights only for venue resources, while retaining independent personal rights. Extending an entitlement flag or allowing a client-supplied `venue_id` is not sufficient.

Two important exceptions to apparent functionality:

1. The account page's venue channel registry, channel-change requests and metrics are browser-local; its metrics are deterministically generated numbers, not actual audience measurements ([E4](#evidence-index)). They are not an admin-backed workflow or usable analytics.
2. Instant Replay and highlights exist, but the inspected web implementation uses a local rolling buffer and browser-local highlights. The repository does not establish a full-broadcast cloud recording, venue video library or public VoD pipeline ([E13](#evidence-index)).

**Recommended starting phase:** freeze the product ownership/permission and subscription contract, inventory the actual target database and deployment in a separate authorized preflight, and exercise compatibility/security tests before additive migrations. Then establish venue identity and membership together with resource-scoped authorization and lifecycle rules. No automatic transfer of existing content is recommended.

### Evidence and verification limits

- Findings are **repository-verified** through source, migrations, tests and documentation; **no production system, Stripe account, schema ledger, actual secrets, deployment configuration or media session was queried in this audit**. Earlier deployment conversations are not independent verification for this audit.
- `schema.sql`, bootstrap scripts, dated migrations, release bundles, staging-generated copies, archived documentation and current code may describe different schema states. The evidence index favors `supabase/migrations`, current source and the baseline `schema.sql`; migrations can replace earlier functions. Do not equate file presence with production deployment. Independently inspect migration ledger, function definitions, RLS/grants, feature flags, Storage policies and deployed bundles before implementation.
- “Missing” means no complete implementation was found in the inspected repository paths; “unverified” means static evidence cannot establish deployment, entitlement behavior or end-to-end execution. No audit tests or builds were run; test files are coverage evidence only. No pricing, capacity, scalability or readiness guarantees are inferred.
- Counts below count **matrix rows**, not screens, source files, deployed features, or tasks. `REUSABLE` means an existing mechanism exists but the proposed venue-scoped workflow is not complete. `COMPLETE` is reserved for the exact proposed end-to-end venue feature.

## 2. Current venue architecture

| Concept | What actually exists | What it is not |
|---|---|---|
| Tournament location | `Tournament.venueName`, city/state and optional `venueId`; standalone `details.venue` is required descriptive text ([E2](#evidence-index), [E8](#evidence-index)). | Text is not proof of ownership or membership; names are not stable identifiers. |
| Subscription tier | `profiles.tier = VENUE` is a tier on a **user**. Web catalog and database capacity rules recognize 128 participants ([E5](#evidence-index), [E6](#evidence-index)). | It is not a subscription attached to a venue entity, and does not delegate rights to other users. |
| Business entity | Baseline `public.venues` has UUID, name, unique slug, email, status, region and timestamps. Its policy is platform-admin-only ([E1](#evidence-index)). | It has no authenticated owner, complete profile, venue membership or self-service management in the inspected schema. |
| Channel owner | Baseline `public.channels.owner_id` references a venue, while active `tdtv_broadcasts.channel_id` is text and `owner_id` is a user. The web channel registry also has browser-local venue types ([E1](#evidence-index), [E4](#evidence-index), [E11](#evidence-index)). | These separate representations do not establish an integrated, venue-controlled permanent channel. |
| Organization of users | `profiles.venue_ids` and permission arrays, role `VENUE_ADMIN`, and Kotlin `VenueMembership`/`VenueRepository` types exist ([E1](#evidence-index), [E3](#evidence-index), [E23](#evidence-index)). | Arrays and model declarations are not relational membership, invitations, scoped permissions, ownership transfer or server enforcement. |

`save_director_tournament` can resolve a submitted `venueId` against `venues`, but still requires the signed-in user to be the tournament owner ([E7](#evidence-index)). This is a location/association capability, not a trusted venue-ownership boundary. A user-provided location must not confer venue access.

## 3. Existing functionality inventory and evidence index

Evidence IDs below are used in every matrix row. “Local” means browser/device state unless otherwise noted.

| ID | Repository evidence |
|---|---|
| E1 | [supabase/schema.sql:29-43,107-149,205-245](supabase/schema.sql#L29-L43): `profiles`, `venues`, legacy `channels`, tournaments, owner FK and initial policies. [trusted_admin_rls.sql:46-49](supabase/migrations/20261217020000_trusted_admin_rls.sql#L46-L49) redefines venue admin policy. |
| E2 | [web/src/lib/tournament.ts:90-118,154-180](web/src/lib/tournament.ts#L90-L118), [TournamentSetup.tsx:709-718](web/src/pages/TournamentSetup.tsx#L709-L718), [Tournament.tsx:676-721](web/src/pages/Tournament.tsx#L676-L721): event data and per-event table assignments. |
| E3 | [web/src/lib/auth.ts:14-18,57-71,103-119,233-235,380-416](web/src/lib/auth.ts#L14-L18): global roles, cached user identity, client permissions and entitlement checks; [PortalRouteGuard.tsx:12-55](web/src/components/PortalRouteGuard.tsx#L12-L55). |
| E4 | [web/src/lib/channel.ts:8-53,76-111,186-220,279-297,330-389,450-550](web/src/lib/channel.ts#L8-L53): local registry, settings, seeded channels, hashed sample metrics and local requests. [AccountPage.tsx:44-73,145-166,326-400](web/src/pages/AccountPage.tsx#L44-L73) exposes venue controls/metrics conditionally. |
| E5 | [web/src/lib/subscription.ts:1-10,36-113,118-150,184-219](web/src/lib/subscription.ts#L1-L10): tier/capability catalog, limits, and client checks; [docs/ENTITLEMENTS.md:15-28,106-146,245-258](docs/ENTITLEMENTS.md#L15-L28) describes intended existing policy. |
| E6 | [venue capacity migration:5-92](supabase/migrations/20261218020000_venue_capacity_limits.sql#L5-L92): owner-profile participant and payout triggers. [director entitlement enforcement:3-65](supabase/migrations/20261218070000_director_entitlement_enforcement.sql#L3-L65): server role/tier checks and tournament/config restrictions. |
| E7 | [shared tournament snapshots:3-94](supabase/migrations/20261218110000_shared_tournament_snapshots.sql#L3-L94), [standalone snapshot wrapper:145-160](supabase/migrations/20261223050000_standalone_tournament_snapshots.sql#L145-L160), [tournamentSync.ts:56-76,105-151,203-205](web/src/lib/tournamentSync.ts#L56-L76): owner-based revisions, client sync, conflict/tombstone paths. |
| E8 | [standalone matches migration:15-87,315-377,404-412,515-544](supabase/migrations/20261223020000_standalone_matches.sql#L15-L87), [standalone snapshots:22-65](supabase/migrations/20261223050000_standalone_tournament_snapshots.sql#L22-L65), [standalone initiation:1-28](supabase/migrations/20261223040000_standalone_broadcast_initiation.sql#L1-L28): per-user ownership, two-player projection and initiation. |
| E9 | [web/src/pages/Tournament.tsx:71,676-721,2221-2232,3380-3400](web/src/pages/Tournament.tsx#L676-L721), [StandaloneTournamentRouting.test.tsx](web/src/pages/StandaloneTournamentRouting.test.tsx): common workspace, camera-table mapping and shared standalone routing. |
| E10 | [event schedule:5-44,57-97](supabase/migrations/20261224010000_tdtv_event_schedule.sql#L5-L44), [interrupted schedule:10-64](supabase/migrations/20261225010000_interrupted_event_schedule.sql#L10-L64), [TdtvViewer.tsx:730-872](web/src/pages/TdtvViewer.tsx#L730-L872): Guide projections, viewer, owner/entitlement joins. |
| E11 | [persistent broadcasts:1-35](supabase/migrations/20261216010000_tdtv_persistent_broadcasts.sql#L1-L35), [channel reuse:1-5,122-156](supabase/migrations/20261219130000_tdtv_channel_reuse.sql#L1-L5), [admin broadcast assignment:6-20,47-105](supabase/migrations/20261219180000_admin_broadcast_assignment.sql#L6-L20): per-owner/session keys and active-channel uniqueness, assignment guard. |
| E12 | [liveRelay.ts:197-218,233-267,323-382](web/src/lib/liveRelay.ts#L197-L218), [broadcast moderation:35-69,106-155](supabase/migrations/20261218010000_tdtv_broadcast_moderation.sql#L35-L69), [INSTANT_REPLAY_ARCHITECTURE.md:79-92](docs/INSTANT_REPLAY_ARCHITECTURE.md#L79-L92): per-viewer P2P, signaling authorization and moderation limitations. |
| E13 | [instantReplay.ts:93-125,777-810](web/src/lib/instantReplay.ts#L93-L125), [localHighlights.ts:1-32,51-86](web/src/lib/localHighlights.ts#L1-L32), [localHighlightReel.ts:168-172,196-216](web/src/lib/localHighlightReel.ts#L168-L172), [INSTANT_REPLAY_ARCHITECTURE.md:3-26,65-105](docs/INSTANT_REPLAY_ARCHITECTURE.md#L3-L26): rolling capture, local IndexedDB/export and Android limitations. |
| E14 | [td_broadcast_logos migration:10-17,26-35,40-78](supabase/migrations/20261219170000_td_broadcast_logos.sql#L10-L17), [tdBroadcastLogos.ts:10-55](web/src/lib/tdBroadcastLogos.ts#L10-L55), [TdBroadcastLogos.tsx](web/src/components/TdBroadcastLogos.tsx): user-scoped defaults, public asset paths and renderer. |
| E15 | [viewer presence:3-58](supabase/migrations/20261220120000_tdtv_viewer_presence.sql#L3-L58), [viewerPresence.ts](web/src/lib/viewerPresence.ts), [player dashboard migration:3-34,69-88](supabase/migrations/20261221040000_player_dashboard.sql#L3-L34): short-lived presence, signed-in watch history and linked tournament history. |
| E16 | [Stripe migration:5-34,67-84,124-143,184-228](supabase/migrations/20261218030000_stripe_subscriptions.sql#L5-L34), [pricing.ts:4-5,25-45,54-68](supabase/functions/_shared/pricing.ts#L4-L5), [reconciliation.ts:30-72](supabase/functions/_shared/reconciliation.ts#L30-L72): per-user customer, offered tiers, synchronized eligibility and fallback. |
| E17 | [portal.ts:1-23](web/src/lib/portal.ts#L1-L23), [build-portal.mjs:7-22,38-59](web/scripts/build-portal.mjs#L7-L22), [App.tsx:135-150,172-225](web/src/App.tsx#L135-L150), [CLOUDFLARE_DEPLOYMENT_GUIDE.md](CLOUDFLARE_DEPLOYMENT_GUIDE.md): portal targets, SPA routing and build conventions. |
| E18 | [AdminConsole.tsx](web/src/pages/AdminConsole.tsx), [adminDashboard.ts](web/src/lib/adminDashboard.ts), [ADMIN_DASHBOARD.md:5-31](ADMIN_DASHBOARD.md#L5-L31), [ADMIN_ADVERTISING_GUIDE.md](ADMIN_ADVERTISING_GUIDE.md): admin surfaces and reported backend boundaries. Documentation is corroborating context, not deployment proof. |
| E19 | [web/src/lib/tournament.test.ts](web/src/lib/tournament.test.ts), [tournamentSync.test.ts](web/src/lib/tournamentSync.test.ts), [tournament.differential.test.ts](web/src/lib/tournament.differential.test.ts), [shared-tournaments.test.mjs](supabase/tests/shared-tournaments.test.mjs), [standalone-matches.test.mjs](supabase/tests/standalone-matches.test.mjs): existing tournament/snapshot coverage. |
| E20 | [broadcastHeartbeat.test.ts](web/src/lib/broadcastHeartbeat.test.ts), [liveRelayNegotiation.test.ts](web/src/lib/liveRelayNegotiation.test.ts), [instantReplay.test.ts](web/src/lib/instantReplay.test.ts), [tdtv-event-schedule.test.mjs](supabase/tests/tdtv-event-schedule.test.mjs), [tdtv-viewer-presence.test.mjs](supabase/tests/tdtv-viewer-presence.test.mjs), [td-broadcast-logos.test.mjs](supabase/tests/td-broadcast-logos.test.mjs): existing media, Guide, presence and logo tests. |
| E21 | [billing.test.ts:258-268](supabase/functions/_shared/billing.test.ts#L258-L268), [stripe-subscriptions.test.mjs](supabase/tests/stripe-subscriptions.test.mjs), [adminAuthorization.test.ts](web/src/lib/adminAuthorization.test.ts), [directorPortalAuth.test.ts](web/src/lib/directorPortalAuth.test.ts), [platform-admin-audit.test.mjs](supabase/tests/platform-admin-audit.test.mjs). |
| E22 | [Turn function](supabase/functions/turn-ice/index.ts), [liveRelay.ts](web/src/lib/liveRelay.ts), [CameraSenderService.kt](androidApp/src/main/java/com/promethean/tdiab/CameraSenderService.kt): shared phone/director-to-viewer media path; actual topology and TURN usage require runtime verification. |
| E23 | [VenueModels.kt:1-27](shared/src/commonMain/kotlin/com/promethean/tdiab/venue/VenueModels.kt#L1-L27), [TournamentCore.kt:550-633,647-695,729-734,801-803](shared/src/commonMain/kotlin/com/promethean/tdiab/domain/TournamentCore.kt#L550-L633), [MainActivity.kt:1390-1397](androidApp/src/main/java/com/promethean/tdiab/MainActivity.kt#L1390-L1397): Kotlin models/capability declarations and Android menu text. |
| E24 | [SharedBusinessRulesTest.kt](shared/src/commonTest/kotlin/com/promethean/tdiab/SharedBusinessRulesTest.kt), [PhaseOneDomainModelsTest.kt](shared/src/commonTest/kotlin/com/promethean/tdiab/PhaseOneDomainModelsTest.kt), [NativeReplayRecorder.kt](androidApp/src/main/java/com/promethean/tdiab/replay/NativeReplayRecorder.kt), [Android replay note](docs/INSTANT_REPLAY_ARCHITECTURE.md#L94-L105). |
| E25 | [platform overlay migration](supabase/migrations/20261218080000_platform_broadcast_overlays.sql), [BroadcastPlatformLogos.tsx](web/src/components/BroadcastPlatformLogos.tsx), [ADMIN_ADVERTISING_GUIDE.md](ADMIN_ADVERTISING_GUIDE.md): platform overlay/advertising is separate from director sponsor logos. |
| E26 | [standalone status](docs/standalone-match-status.md), [public event links migration](supabase/migrations/20261224020000_public_event_links.sql), [PublicEventPage.tsx:18-59](web/src/pages/PublicEventPage.tsx#L18-L59): public event links and feature scope; deployment/Share Event rollout is not established by this audit. |

## 4. Feature gap matrix

**Legend:** COMPLETE = full requested venue workflow implemented and accessible; PARTIAL = some real functionality but incomplete; BACKEND ONLY = authoritative server feature exists without UI; UI ONLY = visible or local UI without corresponding complete backend; REUSABLE = existing non-venue implementation can be adapted; MISSING = no meaningful implementation found; CONFLICT = directly contradicts requested behavior; UNVERIFIED = insufficient proof. Complexity and regression risk are relative estimates for the venue change, not schedules. Dependencies reference phases in section 12. `—` means no corresponding venue-specific database feature found.

| # | Feature | Status | Current evidence / database | Missing and recommended approach | Dependencies | Complexity / risk |
|---:|---|---|---|---|---|---|
| 1 | Dedicated domain, build, navigation | MISSING | E17: portal targets exclude `venue`; — | Add a dedicated target/shell using the same web app and reviewed domain configuration. | P0, P1 | M / M |
| 2 | Shared account login | REUSABLE | E3, E17: Supabase session and existing guard; `profiles` | Reuse Auth; implement venue membership-based portal access and cross-origin sign-in UX. | P1 | M / H |
| 3 | Responsive accessible shell | REUSABLE | E17, E18: shared styles and Admin/Director shells; — | Build venue dashboard/nav with keyboard, screen-reader, mobile and contrast tests. | P1, P2 | M / M |
| 4 | Venue business profile | PARTIAL | E1: `venues(name,slug,contact_email,region,status)`; admin-only policy | Add authorized structured address, logo, contact, social, hours and public description; separate public/private fields and storage. | P1 | M / H |
| 5 | Venue dashboard summary and actions | MISSING | E18: admin summary is platform-scoped, not venue-scoped; — | Compose only authorized venue-specific queries and truthful unavailable states. | P1–P4 | M / M |
| 6 | Venue identity and ownership | PARTIAL | E1: venue UUID exists but no organization membership | Make the venue entity the durable business/resource owner; retain personal ownership paths. | P0, P1 | H / H |
| 7 | Manager / director permissions | MISSING | E3 global `VENUE_ADMIN`; E23 Kotlin roles; no scoped server membership table | Add venue-manager memberships, scoped director permissions, RLS/RPC checks; retain trusted admin semantics. | P1 | H / H |
| 8 | Invite existing / new users | MISSING | E3, E23; existing director onboarding is not a venue invitation; — | Trusted one-time invitation flow bound to venue, actor, role, recipient, expiry and acceptance. | P1 | H / H |
| 9 | Accept / decline / revoke | MISSING | E1 `venue_ids` array is not membership lifecycle; — | Add server-side membership states, audit and immediate authorization checks. | P1 | H / H |
| 10 | Venue management handoff | MISSING | E1 has no manager membership; — | Explicit consent, authorized manager handoff, audit and recovery controls; no separate owner role. | P1 | H / H |
| 11 | Multi-venue affiliation and context switch | MISSING | E1 `venue_ids` and E4 local channel scoping are not authoritative membership | Add many-to-many memberships and explicit per-request context; personal remains default. | P1, P2 | H / H |
| 12 | Venue-scoped subscription delegation | MISSING | E5/E6 read caller or tournament owner's profile tier; E16 billing belongs to user | Resolve entitled venue, membership and resource in server transaction, without elevating personal tier. | P0, P1 | H / H |
| 13 | Venue-owned tournaments | PARTIAL | E1 `tournaments.owner_id` user and optional `venue_id`; E7 owner-only save | Add explicit ownership discriminator/venue owner with compatibility wrapper and audited assigned directors. | P1, P3 | H / H |
| 14 | 128 participants | PARTIAL | E5/E6: Venue **user** profile gets 128; `tournament_players` limit trigger | Resolve limit from venue subscription only for venue-owned event; test concurrent joins and sync. | P1, P3 | H / H |
| 15 | Assign directors to events | MISSING | E7 owner-only access, E8 standalone owner checks; — | Add scoped event assignments and permissions independent of creator; preserve attribution. | P1, P3 | H / H |
| 16 | Existing formats, brackets and scoring | REUSABLE | E2/E7/E9/E19: shared tournament engine and UI; `tournaments`, `tournament_players` | Retain engine; extend scoped loading/saving, conflict checks and all existing formats. | P1, P3 | H / H |
| 17 | Standalone match operations | REUSABLE | E8: `standalone_matches`, public projection, lifecycle/snapshot functions | Add venue ownership and actor checks consistently across paired records, RPCs and triggers. | P1, P3 | H / H |
| 18 | Venue event history / schedules | PARTIAL | E7/E8 owner history, E10 public scheduling | Add venue-scoped queries and historical attribution, including unsynchronized-local-data limitations. | P1, P3 | M / H |
| 19 | Persistent venue table inventory | MISSING | E2 only per-event counts and table assignments; — | Add venue table identities, labels, active flag and safe lifecycle. | P1, P3 | M / H |
| 20 | Live table adjustments | PARTIAL | E2 per-tournament numeric table config and assignment | Map event tables to inventory; preserve current per-event controls and live match invariants. | P3 | H / H |
| 21 | Prevent simultaneous table conflicts | MISSING | E2 assignments only within a tournament; — | Authoritative reservation/assignment transaction, locking/unique constraints and conflict UX. | P3 | H / H |
| 22 | Permanent venue channel and branding | PARTIAL | E1 legacy `channels`; E4 local channel models; E11 session channel IDs | Build trusted persistent channel ownership/assignment and stable public identity integrated with actual directory. | P1, P4 | H / H |
| 23 | Dedicated public venue channel URL | PARTIAL | E10/E17 channel routes exist; E11 active directory is session-based | Resolve permanent venue channel to current authorized live event or safe offline state; preserve legacy URLs. | P4 | H / H |
| 24 | Schedule venue broadcasts | REUSABLE | E10 `tdtv_event_schedule` and public Guide use user-owner joins | Adapt scheduling and projections to verified venue ownership and actor; retain interruption/moderation behavior. | P1, P3, P4 | H / H |
| 25 | Venue-authorized live broadcast | REUSABLE | E9/E11/E12 shared hub, relay, owner checks, moderation | Extend authorization consistently to venue resource and delegated actor; do not duplicate streaming engine. | P1, P3, P4 | H / H |
| 26 | Simultaneous venue broadcasts | UNVERIFIED | E11 unique active `channel_id`; E12 one peer per viewer | One channel cannot carry multiple concurrent independent sessions under current constraint. Multiple distinct channels may be technically possible; validate account/channel assignment, client resources, capacity, cost and product entitlement separately. | P4, decision D6 | H / H |
| 27 | Camera, audio, overlays, recovery | REUSABLE | E9/E12/E22 existing Broadcast Hub, tracks, heartbeat and signaling | Reuse; validate delegated access, pairing, track ownership, reconnection and active revocation. | P1, P4 | H / H |
| 28 | Instant Replay / highlights | REUSABLE | E13 rolling WebCodecs and local IndexedDB/export; E20 tests | Reuse live replay; distinguish ephemeral/local clips from venue-owned cloud assets. | P4 | M / H |
| 29 | Full broadcast recording | MISSING | E13 documents bounded rolling replay, not full stream archive; — | Specify capture, reliable upload/ingest, processing, retention and cost before implementation. | P4, P5 | H / H |
| 30 | Venue-owned library / publish / delete | MISSING | E13 local user/browser highlights; no venue recording catalog found | Add venue-owned metadata and access-controlled storage, processing status, publish/unpublish/delete and audit. | P1, P5 | H / H |
| 31 | Public VoD and Guide integration | MISSING | E10 live/scheduled Guide; E13 local clips; — | Add authorized public playback, privacy controls and a separate recording state/Guide projection. | P5 | H / H |
| 32 | Sponsor logo defaults and renderer | REUSABLE | E14 user/tournament `td_broadcast_logos` and public asset bucket | Add venue namespace, scoped management/default precedence and reuse renderer and existing position/opacity. | P1, P4, P5 | M / H |
| 33 | Platform advertising separation | REUSABLE | E18/E25 admin advertising and platform overlays, separate from TD logos | Preserve platform authority; venue role gets no website ad inventory/campaign permissions. | P1, P5 | M / H |
| 34 | Current live viewer count | PARTIAL | E15 `tdtv_viewer_presence`, `tdtv_broadcast_viewer_count` owner/admin only | Authorize venue-scoped aggregate; describe approximate per-session count. | P1, P4 | M / M |
| 35 | Peak, unique viewers, watch time | CONFLICT | E4 account UI derives numbers from a deterministic hash; E15 only transient presence | Remove/replace fabricated values during implementation; add consent-aware reliable aggregation with definitions, or show unavailable. | P0, P6 | H / H |
| 36 | Historical broadcast and VoD analytics | MISSING | E15 presence expires; E13 no cloud VoD library | Capture bounded, privacy-reviewed event aggregates and recording-playback events; no simulated statistics. | P5, P6 | H / H |
| 37 | Tournament participation / repeat | PARTIAL | E1 tournament-player rows; E15 optional linked player accounts/history | Count retained venue events; distinct/repeat identity is only reliable for consistently linked/consented IDs, not matching names. | P1, P3, P6 | H / M |
| 38 | Venue subscription checkout / billing | PARTIAL | E16 supports user-owned PRO_PLUS/VENUE checkout and reconciliation | Decide billing owner vs venue contract, seat policy and authority; connect existing Stripe service to venue scope safely. | P0, P1, P7 | H / H |
| 39 | Basic / Pro / Pro+ / Venue feature contract | CONFLICT | E5 Pro allows local broadcasting and replay is Pro+; E16 checkout offers only PRO_PLUS/VENUE | Clarify “no live broadcasting” vs local preview, Pro non-streaming recording and Pro+ full recording/VoD; reconcile UI, server, docs and products. | P0, P7 | H / H |
| 40 | Cancellation / payment failure | PARTIAL | E16 paid/trialing and baseline user-tier reconciliation; no venue lifecycle | Define venue access/retention, grace/read-only and active media behavior, reliable reconciliation after missed events. | P1, P7 | H / H |
| 41 | Platform admin oversight | REUSABLE | E18/E21 admin portal, trusted admin checks and moderation audit | Add bounded venue views/actions and audit without weakening trusted-admin guard. | P1, P2 | M / H |
| 42 | Android venue workflow | UI ONLY | E23 `MenuItem(\"Venue\")`, models/capability definitions; no connected venue workflow found | Decide supported mobile platform scope; preserve native features and add server-backed membership rather than treating models as implementation. | P0, P1, P8 | H / M |
| 43 | Venue entitlement seat limits | CONFLICT | E5 web Venue 3 accounts; E23 Kotlin `maxOperators=Int.MAX_VALUE`, `MAX_VENUE_USERS=250` | Decide seat rules and enforce centrally; update platform-specific catalog/UI consistently. | P0, P1, P7 | M / H |
| 44 | Venue invitation delivery infrastructure | REUSABLE | Existing [invite-director](supabase/functions/invite-director/index.ts) and E3 Auth onboarding | Reuse trusted identity/delivery primitives only after review; director provisioning is not venue-scoped membership. | P1 | M / H |
| 45 | Migration of existing director content | MISSING | E1/E7/E8 user ownership and legacy local records | Default no transfer. Provide explicit consent-based mapping and audited transfer only if separately approved. | P0, P1, P3 | H / H |
| 46 | Production configuration and deployment readiness | UNVERIFIED | E17 repository build/deployment conventions only | Inspect live target, Stripe products, OAuth redirects, schema and deployed versions in a separately authorized preflight. | P0, P8 | M / H |

## 5. Database and ownership analysis

### Existing boundaries

- `venues` lacks an owner FK; `profiles.venue_ids` is text-array metadata, not a referentially constrained membership. The profile privilege trigger restricts self-service modification. `channels.owner_id` references a venue, but active broadcasts use a separate text `channel_id` and user `owner_id`. The two must not be assumed linked (E1, E3, E4, E11).
- `tournaments.owner_id` references `auth.users` **ON DELETE CASCADE**; `venue_id` is nullable **ON DELETE SET NULL** (E1). Snapshot saves, sync queries, standalone match writes, public Guide joins, camera presence, logo lookup, broadcast publication and moderation assume user owner equality (E7–E12, E14). Removing a director from a venue is not presently a modeled operation; deleting an account could have cascading consequences. Inventory all FKs before designing retention.
- `standalone_matches` and `tournaments` use a shared event identity with owner-equality and lifecycle protections (E8). A venue change that updates only one table would break safety checks or projections. Retain optimistic revisions, idempotency, standalone player protections and event-type invariants.
- TD logo objects live in a public-readable bucket with UUID/user-prefixed object paths and separate metadata/default rows (E14). Public object visibility is not the same as authorization to upload, replace or apply a logo. Retain media validation; never use public paths to authorize changes.
- Web tournament snapshots have local/offline state, owner-scoped synchronization and conflict handling (E7). Existing locally stored tournaments may never have reached the server. Multiple delegated users editing a shared event create a new collaboration/conflict problem, not solved just by adding an RLS policy.

### Proposed compatible model

1. Extend `public.venues` with business profile fields and a durable venue lifecycle; keep existing IDs and slug constraints. Model users through a new relational `venue_memberships(venue_id,user_id,role,status,...)` with a unique current membership, audited invitation and management-handoff records. A Venue Manager is an individual; no Venue Owner role is proposed. Avoid overloading `profiles.venue_ids` as authority.
2. Introduce explicit resource ownership: e.g. a checked personal-vs-venue owner discriminator plus nullable `venue_owner_id` while retaining `owner_id` for legacy personal resources/attribution, or a separately reviewed equivalent. Enforce exactly one logical owner; store immutable creator and an independently changeable assigned operator. `venue_id` used merely as a location cannot imply ownership. Assess all triggers/FKs before choosing a representation; do not silently repurpose `owner_id`.
3. Make scoped access helpers check `auth.uid()`, active account, active membership, venue state, permission, resource ownership, event assignment where required, and current effective venue entitlement **server-side**. Use trusted RPCs with fixed `search_path`, explicit grants and transactional locks; protect updates from owner reassignment and forged tenant IDs. Keep RLS for direct reads/writes and independently inspect `SECURITY DEFINER` functions that bypass RLS.
4. Update the complete graph: tournament/standalone save and mutation, roster/capacity triggers, sync reads, schedule and public projections, publication/start/heartbeat/end, relay authorization, camera presence, logo metadata and Storage, channel assignment, viewer-count access, admin moderation, history and future recordings. Preserve existing independent user behavior and public projection privacy.
5. Add persistent venue table inventory and event reservations with concurrency-safe unique constraints or time-range exclusion plus locks. Define time semantics, handoff and release. A table label is not an identity. Make inventory removal disable/archive if referenced by history.
6. Add venue asset/recording storage ownership only with explicit public/private separation, upload and size/type limits, authorized deletion, retention, privacy, and cleanup. Avoid `ON DELETE CASCADE` on an employee's identity for venue-owned history; decide anonymization vs historical attribution.

**Migration/backfill:** additive nullable fields and policies first, old user-owned rows remain personal. Only create venue ownership for newly created venue-scoped resources or explicit, auditable, consented transfers; same name/address or old `venue_id` is insufficient. Preserve old URLs, channel IDs, event IDs and snapshots. Test mixed old/new records, rollback compatibility, storage/object retention, user deletion, and manager handoff. Migration of local-only records requires explicit resource-owner action and conflict handling, not a database backfill.

## 6. Authentication and permissions

Supabase Auth and current profile synchronization can be reused; the portal guard is UX, while database/Edge Function checks must remain authoritative (E3/E6/E17). Global `VENUE_ADMIN` and the client `ROLE_PERMISSIONS` cannot represent a user who is a manager at one venue, a director at another, and a private TD elsewhere. Do not issue elevated global profile tier/role merely to unlock venue tools.

Suggested policy boundary: `can_venue(actor, venue, action, resource)` derives scope from the stored resource, never from an untrusted client selection. Use explicit venue context in API requests as a routing hint and verify it against stored ownership. Recheck membership and billing at each write, sensitive read, publication, heartbeat, token/relay authorization and refresh. Invitations need recipient binding, expiry, replay protection, acceptance by the intended authenticated user and transactional single use. Manager handoff needs authorized acceptance and a recovery policy.

**Revocation:** reject new access and operations immediately at the server; decide whether a compliant active broadcaster must stop immediately or can hand off. Existing WebRTC peer connections may continue if a client ignores authorization polling (E12), so do not promise a hard media kill switch without a server-controlled media path. Design explicit handoff, expiration and audit behavior; revocation must not delete venue assets or the director's personal assets.

## 7. Subscription and entitlement analysis

| Intended rule | Repository evidence | Gap / qualification |
|---|---|---|
| Basic: tournament/bracket, no live broadcast | E5/E6 Basic supports core tournament operations; broadcast minimum Pro. | Broadly aligned for existing controls, but local execution and limits are not all server-enforceable. |
| Pro: tournament plus non-streaming recording, no live channel | E5 explicitly permits **local broadcasting** at Pro but denies TDTV; E13 replay/highlights require Pro+. | Define whether local preview/output counts as “live broadcasting,” and what non-streaming recording means. No full-recording implementation was established. |
| Pro+: live, replay, full recording, VoD | E5/E6 network publish + replay at Pro+; E13 bounded local replay/highlights. | Full broadcast recording and hosted VoD are missing; flags cannot make those workflows exist. |
| Venue: Pro+ + venue/staff + 128 | E5/E6 128 is based on user owner tier. E16 Stripe Venue tier is user-scoped. E23 Kotlin limits differ. | Venue-owned subscription, delegated rights, authorized member counts, venue resources and 128-seat enforcement across actors are missing. |

Stripe's repository flow offers only `PRO_PLUS` and `VENUE` price IDs in the audited checkout/pricing service (E16); `PRO` exists in the catalog and server entitlement rules but a corresponding self-service Stripe price was not found there. Do not infer current Stripe Dashboard products, prices, modes or deployed flags from source labels.

Reconciliation considers a subscription entitled when it is active with a paid latest invoice, or trialing, and within period end ([reconciliation.ts:45-72](supabase/functions/_shared/reconciliation.ts#L45-L72)); tests cover representative active/trialing/past-due/canceled cases (E21). `cancel_at_period_end` is stored, but entitlement depends on the current Stripe status, payment and period end; no separate grace policy was found in that rule. A failure is recorded, and synchronized effective tier falls back to the stored baseline where no paid tier qualifies (E16). A complimentary/manual baseline can therefore remain above Basic. Reconciliation is event/customer-driven; timing after missed webhooks, period expiry, live stream continuation, client cached state and actual Stripe configuration require verification rather than promises.

For venue delegation, attach a separately verified subscription relationship to the venue or an explicit payer-to-venue contract; retain individual subscriptions independently. Centralize effective capability checks around **resource ownership plus active venue entitlement and membership**, not the operator's profile tier. Decide billing owner, seat cap, grace/downgrade rules and relationship to complimentary tiers before implementation. A downgrade must not silently delete history, recordings, users or independent resources.

## 8. Reusable components

- **Identity:** Supabase Auth, account screens, trusted onboarding patterns and route guard mechanics (E3/E17), adapted for tenant membership rather than copied role checks.
- **Operations:** existing tournament setup, bracket engine, scoring, snapshot conflict handling, standalone-match projection and history (E2/E7–E9/E19).
- **Media:** `Tournament.tsx` shared Broadcast Hub/controller, WebRTC relay, phone pairing, microphone/camera controls, heartbeat, directory, schedule, moderation and viewer components (E9–E12/E22).
- **Replay and branding:** local rolling replay, scoring snapshots, player introductions and existing TD sponsor logo validation/storage/rendering (E13/E14); adapt ownership, do not claim they are a hosted recording system.
- **Admin/billing:** AdminConsole presentation patterns, trusted audit mechanism, Stripe checkout/webhook/reconcile/portal patterns and tests (E16–E18/E21).
- **Mobile:** existing Android camera sender and shared domain models/tests (E22–E24), after confirming the supported app flows; shared model declarations are not a venue backend.

## 9. Missing components

Server-backed venue manager membership/invitations and handoff, venue-scoped entitlement resolver, durable scoped resource ownership and collaborator assignments, venue-specific dashboard/portal target, complete profile and table inventory/reservations, reliable permanent venue channel mapping, hosted recording/VoD library, reliable historical audience aggregates, and tests for tenant isolation/lifecycle. Existing local channel settings/requests and simulated metrics must not be presented as authoritative (E4).

## 10. Architectural recommendations

1. **One application, dedicated build target.** Extend the existing `web` app with `venue` portal target and a dedicated `dist-venue` build/SPA fallback as used by Director/Admin (E17). Share code and auth; use a separate shell/route group rather than a parallel application or tournament engine. A route-only prototype can validate design, but the proposed hostname needs a hosting target, routing, public build variables, auth redirect allowlists and session handling. Hostname alone is not authorization. Cloudflare Pages project/domain, certificate/DNS ownership and deployment triggers must be assessed and separately approved; do not change existing `watchtdtv.com` GitHub Pages publishing or other portals.
2. **Organization-scoped authority.** Use `venues` as the organization anchor only after validating existing data and semantics. Add membership/role/invitation records and server-resolved effective rights. No cross-venue access through global `VENUE_ADMIN`, copied `venue_ids`, browser local storage or client tier values.
3. **Ownership separate from actor and location.** Keep personal and venue modes distinct at creation and on every mutation. Derive event ownership from persistent state, not the current user's UI choice; preserve creator/assigned director history and historical resources after departure. Never auto-convert existing content.
4. **Adapt existing workflows.** Reuse tournament, standalone, channel, Guide, camera/audio, live relay and logos. Introduce venue-aware repository adapters and authorization in the existing paths with compatibility wrappers. Version/migrate snapshot reads and writes; test older clients and resolve offline edits after membership revocation.
5. **Recordings are a separately sized subsystem.** Reuse replay code where appropriate, but do not represent local 30-second buffers as full recordings or a VoD service. Decide browser capture/upload versus server-controlled media ingress, codecs, interrupted uploads, storage lifecycle, access and monetization. Evaluate cost and reliability before promising a feature.
6. **Simultaneous broadcasts are an explicit option, not an entitlement.** Existing active-channel uniqueness means concurrent independent broadcasts on a single channel are not supported (E11); multiple channels/hosts require a proof of concept and policy review. The host maintains per-viewer peers (E12); upstream bandwidth, CPU, TURN relay traffic/egress, Realtime connections, recordings/transcoding and storage scale with audience/streams. No capacity or cost figures are verified. SFU/managed media could reduce client fan-out or improve enforceability but adds infrastructure and operational cost; do not introduce it merely to build the portal.

**Required technical debt:** replace fabricated venue metrics and local-only venue channel requests with truthful states and authoritative services before presenting them as portal functions; resolve ownership/entitlement drift, offline multi-actor sync, user-delete retention, and moderation/relay revocation before delegating operations. Reconcile mobile/web seat limits and ambiguous Pro behavior before billing changes. **Optional:** general component extraction, broader admin redesign or SFU migration unless product scalability or enforceable media termination requires them.

## 11. Security and regression risks

- Cross-tenant reads/writes, confused-deputy `SECURITY DEFINER` functions, membership invitation abuse, loss of all authorized managers, forged resource assignment, stale offline writes, account deletion cascades and privileged storage paths are the central risks. Validate auth subject, membership, resource owner, action and entitlement together under database locks.
- Public projections must not leak membership, private contact, billing, payouts, internal notes, recording keys or unapproved assets. Public logos are already public objects (E14). Keep website ad management separate from sponsorship controls.
- Revocation and payment failure can race with scoring, publication, heartbeat, replay, object upload or multi-user edits; define safe handoff and access/retention semantics. Existing P2P cannot guarantee forced disconnection (E12).
- Keep independent director signup/auth, subscriptions, tournament setup, all bracket formats and dynamic table operations, standalone scoring, snapshots, conflict resolution, broadcasts, replay, camera/mic, Guide/status recovery, TDTV viewing/comments/fullscreen, Admin moderation, public channel links and Android camera sender working. Preserve database IDs and existing users; do not infer production migration state.
- Existing tests E19–E21/E24 provide a starting point. Add a real Supabase integration matrix for two venues, multiple managers/TDs, one independent TD, suspended/revoked members, unauthorized direct table access and Storage paths; concurrent seating/table assignment, permissions/entitlements after cancellation, manager handoff, event sync conflicts, stale tokens, active handoff, standalone projections, historical ownership and old/new clients. Browser/device E2E and real multi-peer tests are also necessary.

## 12. Proposed implementation roadmap

Phases are dependency-ordered proposals, not authorization to deploy. Each phase should ship behind a reviewed flag where needed and include a compatibility rollback plan. Database migrations must be additive, separately reviewed and tested on a production-like isolated Supabase environment. Schema rollback means forward-compatible disablement or a reviewed corrective migration, not deleting historical data.

### P0 — Contract and compatibility baseline

- **Objective/reuse:** define venue vs personal ownership, billing and capabilities; inventory E1–E26 and existing release tests.
- **Changes/dependencies/migrations:** decisions D1–D8, independently compare production ledger/functions/RLS and deployed versions only with authorization; no schema migration.
- **Security/acceptance:** document authorization matrix and no implicit transfer; identify authenticated subjects and object retention. Acceptance: agreed tier/seat/revocation policy and reproducible baseline, with unknown production state explicitly resolved.
- **Automated/manual:** run existing web/SQL/shared tests in isolated environments; manually inventory user, event, channel, admin and Android workflows and verify current deployment. **Complexity:** M. **Rollback:** no runtime change; retain evidence.

### P1 — Venue identity, membership and entitlement boundary

- **Objective/reuse:** extend `venues`, Supabase Auth, trusted RPC and Stripe reconciliation patterns (E1/E3/E6/E16).
- **Changes/dependencies/migrations:** after P0, additive profile fields, venue-manager membership/invitation/handoff and venue billing association, scoped authorization helpers and audit; preserve legacy profiles and personal paths.
- **Security/acceptance:** least privilege, manager continuity, transactional invite acceptance/revocation and explicit resource-owner/actor separation. Acceptance: users may belong to multiple venues, access only authorized ones and retain personal capabilities without tier leakage.
- **Automated/manual:** RLS/definer-function two-tenant and direct API tests, expiry/replay/transfer races, billing and stale-session tests; manually invite existing/new users, decline, revoke, transfer and switch contexts. **Complexity:** H. **Rollback:** disable venue routes/features; retain memberships/audit and old personal paths.

### P2 — Portal shell, business profile and dashboard

- **Objective/reuse:** dedicated venue build and responsive shell based on existing route/build/admin components (E17/E18), profile from P1.
- **Changes/dependencies/migrations:** P1 plus host/build/redirect configuration in isolated environment; profile fields and scoped read/write migrations if not included in P1. Only real authorized data appears; unavailable metrics are labeled.
- **Security/acceptance:** route guard is not authority, safe account switching, public/private profile and logo access reviewed. Acceptance: keyboard/accessible responsive portal with accurate subscription state and empty/error/loading views.
- **Automated/manual:** portal resolution, auth/role, cross-venue and responsive/a11y tests; manually verify login, profile and context switching on desktop/tablet/mobile. **Complexity:** M. **Rollback:** disable build/route while preserving venue records.

### P3 — Venue events and tables

- **Objective/reuse:** share E2/E7–E9 tournament, standalone and table workflows.
- **Changes/dependencies/migrations:** P1; additive event ownership/actor assignments, table inventory and reservations; update snapshot sync, capacity triggers, standalone owner/lifecycle projections and history queries. P2 supplies UI, but backend work can be staged before it.
- **Security/acceptance:** enforce venue entitlement and event assignment, isolate personal events, transactional table conflicts, retain history after removal. Acceptance: two directors manage an authorized venue event, 128 participants work with valid venue tier, conflicting reservations fail and independent events remain unchanged.
- **Automated/manual:** concurrency, 128/129 limits, cross-tenant RLS, optimistic conflict/offline/revocation, bracket and standalone regression; manually test live table changes, director departure and retained history. **Complexity:** H. **Rollback:** turn off new venue writes, preserve ownership mappings and snapshots, maintain legacy readers.

### P4 — Channel, scheduling and broadcasts

- **Objective/reuse:** adapt E9–E12/E14/E22 shared hub, camera, media, Guide and recovery.
- **Changes/dependencies/migrations:** P1/P3; stable venue channel assignment, authorization for delegated actors, broadcast/schedule/projection and logo joins; adapt moderation and directory without duplicating media transport.
- **Security/acceptance:** separate venue operator from owner, prohibit unauthorized revive and cross-venue relay, preserve administrative moderation. Acceptance: authorized director broadcasts a venue event, personal channel and existing links remain intact, temporary interruption recovers, unauthorized/revoked actions fail.
- **Automated/manual:** RPC/RLS, channel collision, Guide reconciliation, heartbeat, replay/scoreboard and handoff tests; manually exercise real desktop/phone camera, viewer, mute, reconnect, fullscreen and moderator paths in staging. **Complexity:** H. **Rollback:** disable venue publication and route new work to existing personal pipeline; preserve active-session and historical records.

### P5 — Recordings, VoD and venue sponsorship

- **Objective/reuse:** E13 local replay and E14 logo renderer, validation and upload patterns.
- **Changes/dependencies/migrations:** P1/P4; new recording catalog/storage, processing and publication lifecycle; scoped venue logo defaults and asset ownership; event/Guide integration. Keep platform advertising outside venue permissions.
- **Security/acceptance:** permissions and explicit public publication, access-controlled storage, deletion/retention, consent and abuse controls. Acceptance: an authorized venue recording survives director departure, can be published/unpublished/deleted under policy and existing overlays remain correct.
- **Automated/manual:** upload retry, private/public playback, object RLS, deletion, retention, logo defaults, revocation and media failure tests; manually verify long recording, replay, playback and cross-venue denial with real devices. **Complexity:** H. **Rollback:** stop new ingestion/publication, retain existing blobs/metadata and provide controlled recovery.

### P6 — Analytics

- **Objective/reuse:** aggregate truthful E15 presence and event records; replace E4 simulated analytics.
- **Changes/dependencies/migrations:** P1/P3/P4 and P5 for VoD; define event schema, retention, batch aggregation and reporting reads. Do not infer real people from sessions or names.
- **Security/acceptance:** minimize personal data, prevent cross-venue reads, document definitions and missing data. Acceptance: dashboard distinguishes unavailable, real zero and estimated session counts; historical metrics are derived from retained events.
- **Automated/manual:** fixtures for deduplication, sampling/expiry, late events, privacy and cross-tenant filters; manually reconcile totals to controlled test sessions. **Complexity:** H. **Rollback:** disable new collection/reporting while preserving policy-governed retained aggregates.

### P7 — Billing lifecycle integration

- **Objective/reuse:** adapt E16 checkout/customer portal/webhook/reconciliation, not a parallel billing stack.
- **Changes/dependencies/migrations:** P0/P1 and agreed contract; venue billing relationship, pricing and lifecycle state, seat limits and server enforcement. P4/P5 activation depends on actual purchased features; ordering may move earlier if needed for launch.
- **Security/acceptance:** verified server webhook, idempotency, payer permissions, trial/payment/grace semantics, no accidental change to personal subscription. Acceptance: paid, canceled, past-due, expired and manually granted scenarios produce the agreed venue-only access.
- **Automated/manual:** Stripe test-mode sync/replay/out-of-order/missed event and concurrent checkout tests, permission and downgrade/retention tests; manually use isolated test customer and verify portal recovery. **Complexity:** H. **Rollback:** disable venue checkout and new grants; retain billing events and reconcile through trusted operators.

### P8 — End-to-end regression and controlled deployment

- **Objective/reuse:** E19–E24 tests and existing build/deployment pipelines.
- **Changes/dependencies/migrations:** all enabled phases; staged additive migrations with verified rollback/forward-fix, builds, approved hosting and auth redirects. Deploy only after separate authorization.
- **Security/acceptance:** real Supabase RLS/storage tests, tenant isolation, billing and moderation with non-admin users; no false production-readiness claim. Acceptance: legacy director, viewer, admin, Android and public links pass alongside venue flows, with monitoring and owner approval.
- **Automated/manual:** run full web, SQL and shared/Android suites, deployment smoke/a11y tests and multi-browser/device live tests; manually verify production-like datasets and rollback on staging. **Complexity:** H. **Rollback:** disable feature flags and new venue traffic, restore previous compatible builds and retain all user/venue records.

## 13. Unresolved product decisions

| ID | Decision needed before implementation |
|---|---|
| D1 | Who creates/verifies venue entities; which managers may administer each venue; how are manager handoff and recovery approved? |
| D2 | Exact manager/director permissions, event-level assignments, invitation expiry, seat count and whether directors may affiliate with unlimited venues? Current web says 3 seats, shared Kotlin differs. |
| D3 | Can any existing director content be transferred, by whom and with what explicit consent? Default is no transfer. How long are departing directors' names and venue records retained? |
| D4 | Is Pro “no live broadcasting” intended to prohibit its currently documented local broadcast, or only TDTV publishing? What specific non-streaming recording does Pro include? |
| D5 | Venue billing payer, existing Venue-tier subscriber migration, complimentary tiers, trial/grace period, payment failure and downgrade effects on live broadcasts, staff and stored recordings? |
| D6 | One permanent channel only, or optional multiple simultaneous channels/broadcasts? If later desired, what concurrent streams/viewers, latency, cost and hard-revocation requirements? |
| D7 | Full recording and VoD retention, consent, formats, public/private default, storage/egress budgets, moderation, deletion and Guide treatment? |
| D8 | Table reservation time windows, overlap rules, active-match reassignment, offline behavior, and venue-specific versus shared schedule? |
| D9 | Which analytics definitions, reporting periods, privacy/consent and retention are acceptable? Are approximate live session counts sufficient? |
| D10 | Is a native Android venue portal required at launch, or only web/mobile-responsive access plus existing Android camera sender? |
| D11 | Venue public profile fields and visibility, sponsor default precedence, and branded channel approval/numbering rules? Platform website advertising remains platform-controlled. |

## Classification totals

| Classification | Rows |
|---|---:|
| COMPLETE | 0 |
| PARTIAL | 12 |
| BACKEND ONLY | 0 |
| UI ONLY | 1 |
| REUSABLE | 12 |
| MISSING | 16 |
| CONFLICT | 3 |
| UNVERIFIED | 2 |
| **Total** | **46** |

Counts describe the selected feature decomposition; a row can depend on multiple existing systems and does not measure effort or release readiness. Existing server-only building blocks are described in the matrix and evidence index, but no selected end-to-end feature is classified BACKEND ONLY.
