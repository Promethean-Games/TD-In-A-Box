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

The Stripe migration `20261218030000_stripe_subscriptions.sql` is an existing, separately maintained change in the worktree and was not edited as part of this admin refactor. Do not apply any migration to production without explicit authorization, backup, isolated verification, and review of the complete pending migration set.

## Rollback

Revert the web deployment to the prior `dist-admin` artifact. For a database rollback, first confirm audit retention requirements and export the new audit table. In a reviewed migration, drop only the `append_tdtv_moderation_admin_audit` trigger and function, the trusted channel read policy/grant introduced here, and the `platform_admin_audit_events` table and indexes. Do not drop shared tables or remove any other admin policies. The new migration has not been applied.

## Required pre-production steps

- Apply migrations only in a staging Supabase project and verify RLS/function behavior.
- Configure the existing public Supabase URL and anon key; never put service-role, Stripe, TURN, or other private credentials in `VITE_*`.
- Independently build and deploy only after staging checks; confirm redirect allowlists and current trusted admin provisioning.
- Build and regression-check director and public viewer artifacts; the current admin-only build passing does not prove those apps.
