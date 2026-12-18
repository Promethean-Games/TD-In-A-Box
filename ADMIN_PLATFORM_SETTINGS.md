# TDTV Platform Settings

## Available behavior today

No general server-side platform settings table or settings service is present. The admin portal reports the Supabase client configuration and unknown health without changing production configuration. Stripe feature flags and secrets remain outside the browser.

Broadcast sponsor overlay text can be edited in the page, but the current code persists it to this browser's `localStorage`. The portal explicitly labels this scope; it is not a shared production setting and should not be treated as an administrator-wide configuration.

## Settings not implemented

General platform identity/timezone, maintenance mode, broadcasting restrictions/timeouts, tournament defaults, ad delivery controls, notification settings, health checks, and integration status do not have validated server persistence and application consumers. No decorative toggles are provided. Maintenance mode and production settings were not changed.

## Future requirements

Add a typed, versioned settings model with trusted-admin read/write RLS or RPCs, per-field validation, change audit events, and explicit consumers in the relevant server/application services. Separate platform defaults from director preferences. Require confirmation for disruptive changes; maintenance mode must preserve trusted admin access. Never expose environment secrets or allow settings to bypass authorization or `STRIPE_CHECKOUT_ENABLED`.
