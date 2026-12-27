# TDTV venue advertising

The local migration `20261226080000_venue_advertising.sql` adds the website
advertising tables, RPCs and `venue-advertising` Storage bucket. It does not
change in-stream overlays. It depends on the channel identity, account
affiliation, standalone match, subscription and platform audit migrations.
Do not deploy it without verifying the target schema and reviewing the
outstanding migration dependencies; do not replay historical migrations or
repair the migration ledger.

A manager uses **Branding & Advertising** to select a venue and explicitly
assign an owned, synchronized tournament or standalone match to it. An event's
physical `venue_id` and location text never imply venue ownership. Assignments
are persistent and cannot be transferred through this interface. The server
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

The browser decodes PNG, JPEG or WebP images and checks dimensions up to
4096 × 4096 and a 2 MB limit before upload. Storage restricts bucket MIME types
and size, and RLS scopes uploads to authorized managers. **Storage does not
independently decode image bytes or enforce dimensions:** an authenticated
client bypassing the interface can send a spoofed MIME type or different
dimensions. Review this limitation before deployment. Storage assets are
public and should not contain private information. HTTPS destination URLs are
checked by both the client and database.

The desktop and mobile images in `docs/mockups/tdtv-venue-desktop.png` and
`docs/mockups/tdtv-venue-mobile.png` are screenshots of static concepts, not
captures of the running application or evidence of real-device testing. Their
sample logo and creative are illustrative.
