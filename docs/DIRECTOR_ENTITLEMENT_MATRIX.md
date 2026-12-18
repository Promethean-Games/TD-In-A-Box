# Director entitlement enforcement matrix

This is an implementation audit, not a promise that a browser can enforce paid features securely. `docs/ENTITLEMENTS.md` and `web/src/lib/subscription.ts` define the product policy. Browser state and code can be modified by the user; a local-only operation has no server security boundary. Server checks below apply only to the named server resource, not to the separate browser-local tournament engine.

| Feature | Minimum | Client enforcement | Server enforcement | Limitations |
| --- | --- | --- | --- | --- |
| Single/double elimination, roster, multi-table, live match control, payouts | Basic | Tournament store/setup | Tournament ownership RLS; active owner on inserts/updates; participant and venue payout triggers | Browser-local engine bypasses database entirely |
| Basic tournament history | Basic | Tier catalog and local store | Owner RLS for database tournaments | Five-record limit is local; server records and local records are separate |
| Active tournament allowance | Basic | Local tier limits | No active-count enforcement | Local state is mutable |
| Participant limit | Basic | Local store limit: 16/32/48/128 by tier | Serialized registration trigger on `tournament_players` | Does not cover browser-local roster |
| Modified elimination and chip tournament | Pro | Setup and store | `enforce_tournament_plan` on database inserts and format/owner changes | Existing paid-format records remain editable after downgrade; local execution is not tamper-proof |
| Race tracking and custom race formats | Pro | Setup and local store | No equivalent race fields/checks in database schema | Browser-local |
| Tournament templates | Pro | Setup and local store; tier limit | `enforce_tournament_plan` blocks new templates and conversion to template for Basic | Database template count limit is not enforced; existing records retained |
| Expanded history and statistics | Pro | Tier catalog / local UI | Owner RLS only | No independent server-tier check for historical records |
| Player database, universal ID, player history | Pro | `canAccessEntitlement` and local UI | No verified paid identity service in current schema | Local data is mutable; no claim of protected shared player database |
| TD profile and identity | Pro | `identity.td_profile` check | Profile ownership RLS; access fields protected by trigger | Basic director account profile is separate from the paid TD identity feature |
| Local broadcasting and basic overlays | Pro | Broadcast panel and `broadcast.local` | Broadcast config writes require active Pro or higher via RLS | Camera/overlay execution is browser-local; old config remains readable/deletable |
| TDTV publishing and network identity | Pro+ | `broadcast.tdtv` | `publish_tdtv_broadcast` and related RPCs use server profile tier and active status | Assigned channel and moderation restrictions still apply; TDTV viewing is free |
| Advanced overlays and branding | Pro+ | Entitlement catalog and broadcast UI | No dedicated server policy on individual overlay/branding fields | Broadcast config writes require Pro, not Pro+; local rendering is not tamper-proof |
| Sponsor placement and rotation | Pro+ | Sponsor slot controls | Shared sponsor table mutations restricted to administrators | Local sponsor slots are not server-enforced |
| Multi-camera and camera-to-table assignment | Pro+ | Broadcast camera controls | TDTV publication requires Pro+ | Local media access and switching cannot be secured by client checks |
| Featured-table program switching | Pro+ | Entitlement catalog and local broadcast code | TDTV publication requires Pro+ | Local switching cannot be secured by client checks |
| Instant replay, trimming, slow motion, local highlights and reels | Pro+ | `broadcast.instant_replay` and related local controls | TDTV publication requires Pro+; no server-controlled local media processing | Replay and exports run in the user's browser and can be modified |
| Venue network, venue identity, advertising | Venue | Venue and broadcast gates | Venue mutation restricted by RLS; TDTV publishing checks tier | Venue-level advertising/presence does not have a complete server delivery implementation |
| Multiple TD/staff accounts and venue administration | Venue | Catalog, account controls | Venue writes require trusted administrator; no customer staff provisioning API | Three-account limit is not enforced by an implemented staff service |
| Internal administration | Internal | Navigation and permission display | Trusted-admin RPC/RLS validates profile, administrator configuration, and confirmed Auth email | Browser role alone does not grant server administration |

`public.director_server_entitled` is the server-side check for supported tournament/broadcast writes. It reads the stored profile and Auth ban status rather than JWT or client tier values. The client catalog remains the source for UI decisions; do not treat it as an authorization boundary. Server and client definitions need coordinated review whenever entitlements change.
