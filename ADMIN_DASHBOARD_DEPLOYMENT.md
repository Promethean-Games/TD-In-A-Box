# TDTV Admin Dashboard Deployment

## Existing independent builds

The existing Cloudflare Pages setup is preserved:

| Portal | Build command | Output |
|---|---|---|
| Admin | `npm run build:admin` | `web/dist-admin` |
| Tournament directors | `npm run build:directors` | `web/dist-directors` |
| Public TDTV | `npm run build:tdtv` | `web/dist` |

Run commands from `web` in the Cloudflare build environment. The portal scripts set path-based routing and write an SPA `_redirects` file. No Cloudflare Pages configuration, custom domain, secret, or production environment was modified.

## Migration ordering

In an isolated Supabase project, first confirm the existing bootstrap and trusted-admin prerequisites. The audit migration depends on:

1. `20261217020000_trusted_admin_rls.sql` (`public.is_platform_admin_user()`).
2. `20261218010000_tdtv_broadcast_moderation.sql` (`public.tdtv_moderation_audit`).
3. `20261218040000_platform_admin_audit.sql`.

The current migration directory also contains `20261218050000_director_onboarding.sql`, `20261218060000_conversion_analytics.sql`, and `20261218070000_director_entitlement_enforcement.sql`; later migrations depend on objects established earlier in the ordered set. The Stripe migration `20261218030000_stripe_subscriptions.sql` is existing billing infrastructure. The complete current migration set was applied by the isolated PGlite compatibility harness, but not by Supabase CLI/local or staging. Before deployment, inspect the complete pending set and confirm which migrations are already applied in the target project. Do not apply any migration to production without explicit authorization, backup, isolated verification, and review.

### Current migration dependency notes

The checked-in sequence starts with persistent comments/broadcasts (`20261216000000`, `20261216010000`), then profiles and trusted administrator helpers (`20261217010000`, `20261217020000`, `20261217030000`). The operations below depend on those base objects; preserve timestamp order:

| Migration | Direct prerequisites or objects it extends |
|---|---|
| `20261218010000_tdtv_broadcast_moderation.sql` | Broadcast directory/tables, `auth.users`, profiles, and `public.is_platform_admin_user()`. |
| `20261218020000_venue_capacity_limits.sql` | Existing tournament and venue-capacity schema plus `public.is_platform_admin_user()`. |
| `20261218030000_stripe_subscriptions.sql` | `auth.users`, profiles, trusted administrator predicate, and Stripe Edge Function/service-role callers. |
| `20261218040000_platform_admin_audit.sql` | `public.tdtv_moderation_audit`, `public.is_platform_admin_user()`, `public.channels`, and `gen_random_uuid()`. |
| `20261218050000_director_onboarding.sql` | Profiles, `auth.users` app metadata, and the subscription tier/role schema. |
| `20261218060000_conversion_analytics.sql` | Profiles, `director_welcome`, Stripe checkout attempts and `stripe_apply_sync`, plus the trusted administrator predicate. |
| `20261218070000_director_entitlement_enforcement.sql` | Auth/profile entitlement data, tournaments including `format` and `is_template`, broadcast configs, and `public.is_platform_admin_user()`. |
| `20261218090000_admin_director_accounts.sql` | Trusted administrator predicate, audit helper, director profiles and Auth metadata. |
| `20261218100000_director_complimentary_tiers.sql` | Director accounts, Stripe synchronization and conversion analytics, trusted administrator predicate, and audit helper. |

Director management also requires the `invite-director` and `admin-director-password-reset` Edge Functions. Set their server-side `DIRECTOR_INVITE_REDIRECT_URL` to the HTTPS director portal URL and `DIRECTOR_PASSWORD_RESET_REDIRECT_URL` to that portal's `/password-reset` page, add both URLs to Supabase Auth's redirect allowlist, and configure email delivery. Deploy the migration before the functions and admin portal. Invitations require a unique username and ask recipients to set a password; administrators can edit names and usernames, send password reset emails to the email address on the director's Auth account, while directors change their own sign-in email. Deactivation retains the Auth account, tournaments, and billing records; it does not cancel Stripe subscriptions. Reactivation restores any prior Auth ban and does not override separately suspended accounts.

Invitation sending and audit recording are separate requests: if the interface reports an audit failure or an uncertain result, inspect the account and audit log before retrying. Test the complete email invitation flow and deactivation/reactivation in a disposable Supabase project before release.

The Directors page can change a complimentary access baseline without changing Stripe subscriptions, charges, or cancellation. The effective tier is the higher of the baseline and the last verified paid tier. Deploy `admin-reconcile-director` with the existing Stripe reconciliation configuration. Existing Stripe customers must complete a successful billing reconciliation after this migration before administrators can change their baseline; use **Sync billing** in Directors when prompted. A missing verified snapshot is never treated as proof of no paid access. Changes are audited and persist through later Stripe syncs. Directors may need to refresh their session to see updated access.

This dependency summary is based on the migration files and the isolated compatibility run; it is not a report of what is pending in any remote project's migration history. No down-migration scripts are supplied for the full sequence. Rollback of the audit extension is described below; rollback of other migrations needs a separate reviewed procedure that accounts for their downstream callers/data and must not be inferred from this ordering.

## Rollback

Revert the web deployment to the prior `dist-admin` artifact. For a database rollback, first stop dependent admin mutations, confirm audit retention requirements, and export the new audit table. In a separately reviewed rollback migration, drop only the `append_tdtv_moderation_admin_audit` trigger/function, the `reject_platform_admin_audit_update` trigger, `append_platform_admin_audit_event` and `reject_platform_admin_audit_mutation` functions, the `trusted_admin_reads_platform_admin_audit_events` and `trusted_admin_reads_platform_channels` policies plus the channel read grant, and finally the audit table/indexes if retention approval permits. Preserve the pre-existing moderation audit table and trusted-admin authorization function. Do not drop shared tables or remove unrelated admin policies. This migration has not been applied to production.

## Required pre-production steps

- Apply migrations only in a staging Supabase project and verify RLS/function behavior.
- Run the full migration set against a Supabase local stack or isolated project matching target extensions, roles, auth schema and existing migration history; the repository's PGlite check is compatibility coverage, not a substitute.
- Configure the existing public Supabase URL and anon key; never put service-role, Stripe, TURN, or other private credentials in `VITE_*`.
- Independently build and deploy only after staging checks; confirm redirect allowlists and current trusted admin provisioning.
- Build and regression-check director and public viewer artifacts; the current admin-only build passing does not prove those apps.
