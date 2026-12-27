# TDTV venue advertising

The local migration `20261226080000_venue_advertising.sql` adds the website
advertising tables, RPCs and `venue-advertising` Storage bucket. It does not
change in-stream overlays. It depends on the channel identity, account
affiliation, standalone match, subscription and platform audit migrations.
Do not deploy it without verifying the target schema and reviewing the
outstanding migration dependencies; do not replay historical migrations or
repair the migration ledger.

A manager chooses event ownership during tournament or standalone match
creation: one eligible venue is selected automatically, multiple eligible
venues are selectable, and Independent Event remains available. An event's
physical `venue_id` and location text never imply venue ownership. Assignments
are persistent and existing event ownership is not changed by creation retries. The server
requires an active `VENUE_ADMIN` profile with the venue in `venue_ids`, an
active venue, and a synchronized active or trialing Venue Stripe subscription
whose current period has not ended. Complimentary tiers without such a
subscription are not treated as active subscriptions by this feature.

The viewer resolves public branding by broadcast ID, validates eligibility on
the server, and refreshes it every 45 seconds. Each placement falls back to the
existing Par for the Course ad if its venue creative is absent, disabled,
moderated, or fails to load. All placements are outside the fullscreen player.
Administrators can disable or restore a placement in **Broadcast Overlays**;
moderation is recorded in the platform audit stream and managers cannot clear
an administrative disablement.

The browser checks images for immediate feedback. The authenticated
`venue-advertising-upload` Edge Function independently verifies venue access,
decodes PNG, JPEG or WebP, checks dimensions and the 2 MiB limit, strips
metadata, and publishes a re-encoded PNG. Configuration accepts only assets
registered for the same venue, placement and variant. Direct client uploads
to the advertising buckets are denied by the feature's policies. Published
assets are public and must not contain private information. HTTPS destination
URLs are checked by both the client and database.

Accepted dimensions are 970x90, 728x90 or 468x60 for desktop banners;
320x50, 290x50 or 320x100 for mobile banners; and 300x250, 250x250 or
336x280 for TDTV-06. Logos are limited to 2048x2048.

## Deployment dependencies

After review and explicit production approval, verify that the existing core,
subscription, audit, standalone match, channel identity and account affiliation
schema dependencies are present. Verify target state rather than relying solely
on the migration ledger. Apply only missing, reviewed migrations in order:

1. `20261226080000_venue_advertising.sql`
2. `20261226090000_venue_event_creation.sql`
3. `20261226100000_validate_venue_advertising_assets.sql`

The third migration refuses to run if any old advertising files or
configured asset paths exist. If assets already
exist, stop and review their preservation and validation instead of deleting
them or bypassing the preflight.

The upload function requires Supabase CLI 2.7.0 or later, Docker, and its
locally installed WASM dependency. From the repository root, after approval:

```powershell
npm ci --prefix supabase\functions\venue-advertising-upload
supabase functions deploy venue-advertising-upload --project-ref <PROJECT_REF>
```

Do not use `--use-api`: Supabase requires Docker bundling for static WASM.
Validate the function and storage permissions in a staging environment before
publishing the matching web builds. WASM packaging and real Storage behavior
have not been verified by the local PGlite and mocked HTTP tests.

The desktop and mobile images in `docs/mockups/tdtv-venue-desktop.png` and
`docs/mockups/tdtv-venue-mobile.png` are screenshots of static concepts, not
captures of the running application or evidence of real-device testing. Their
sample logo and creative are illustrative.
