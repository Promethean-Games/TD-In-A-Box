# TDTV Admin Advertising Guide

## Current state

There is no advertiser/campaign database, creative storage, placement targeting, delivery endpoint, impression/click analytics, or advertising payment ledger in the current repository. The web app has permanent broadcast sponsor overlay defaults stored in browser `localStorage`; these are not campaigns and do not provide cross-admin synchronization. The portal therefore does not offer campaign creation, publishing, performance counts, or advertising revenue.

## Required services before campaign operations

The production design needs RLS-protected advertiser, campaign, creative, placement, and payment records; a public delivery projection containing only approved creative/placement fields; server-side schedule, targeting, priority, and impression-limit checks; safe image-only uploads; HTTPS destination URL validation; and a deduplicated event endpoint that excludes previews.

Define viewable-impression qualification, replay/re-render deduplication, click tracking, fair rotation, expiration, house fallback, retention, privacy, and reporting semantics before viewer integration. Do not place arbitrary third-party scripts or campaign hard-coding in viewer components. Contract value must remain distinct from verified advertising payments.

## Migration and delivery status

No ad-campaign migration, viewer delivery engine, or live placement integration was added. Existing sponsor overlay behavior is described on the Platform Settings page as browser-local only.
