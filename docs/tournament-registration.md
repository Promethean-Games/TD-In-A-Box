# Account-based tournament registration

Status: implemented locally. **Not deployed, not verified in production, not tested on a physical device.**
No production migration was run and no notification was sent to a real participant.

## 1. Architecture audit

| Area | Existing | Decision |
| --- | --- | --- |
| Authentication | Supabase Auth, `profiles` (role, tier, status), `viewer_profiles`, `player_profiles` | Reused. Participation is a row linking an account to a tournament; no new role. |
| Venues and Directors | `venues` (slug), tournament `owner_id`, `director_server_entitled` | Reused for public links and management checks. |
| Tournament records | `tournaments.sync_snapshot`, written by the Director client | Server reads it and never writes it. |
| Personalized QR | `tournament_notification_credentials`, `/participant-status` | Kept under "Personal player links (legacy)". |
| Push | VAPID secrets, `tournament-push` function, Cron, pg_net, Vault, service worker | Reused and extended with an account delivery loop. |
| Public viewing | `tdtv_broadcasts`, public TDTV viewer | Reused for Watch Live. |
| Capacity | `tournament_participant_limit` (16/32/48/128) | Reused. No new restrictions. |

Conflicts found: `tournaments.id` is `text` in upgraded projects and `uuid` in new ones, and
`tournaments.name` / `venue_id` may be absent. The migrations handle both id types and read the
optional columns defensively.

## 2. Implementation by phase

| Phase | Implemented | Limits |
| --- | --- | --- |
| 1 Audit | Section 1 | |
| 2 Identity | Existing accounts, participant profile with optional photo/city/state/ZIP, one registration per account and tournament | |
| 3 Links and QR | `/join/{code}`, `/venue/{slug}`, `/director/{slug}`; display, fullscreen, PNG, print, copy, share | Director slug is created once from the username. |
| 4 Landing page | Details, registration states, Join, View Bracket, Watch Live, I'm Already Registered, return after sign-in | Fields such as city or entry fee show only when the tournament record has them. |
| 5 Roster | Statuses, separate payment status, Director actions, server capacity lock, waitlist | Confirmed-only bracket eligibility is applied by the Director client. |
| 6 Linking | Director-approved requests; no name auto-matching | |
| 7 Enrollment | Exact prompt wording, six states, device reuse, opt-out, iOS instructions, in-app list | |
| 8 Alerts | Confirmation, waitlist promotion, starting, on deck, assigned, reassigned, final call, announcement, eliminated, completed, acknowledgment | "Dispatched" means the push service accepted it, not that a device received it. |
| 9 Dashboard | Status, opponent, table, race, round, score, record, finish, bracket highlight, controls | |
| 10 History | Tournaments, matches, win/loss, finishes, head-to-head, favorites | No ratings or leaderboards yet. |
| 11 Security | See section 6 | |
| 12 Accessibility | Large controls, confirm dialogs, labelled states | No assistive-technology or contrast audit was run. |
| 13 Testing | See section 8 | |

## 3. Database changes

Registration: `participant_profiles`, `director_public_slugs`, `tournament_listings`,
`tournament_registrations`, `tournament_account_link_requests`, `participant_favorites`,
private storage bucket `participant-avatars` with an own-folder policy.

Notifications: `account_push_subscriptions`, `participant_notification_preferences`,
`participant_notifications`, `participant_push_deliveries`, `participant_acknowledgments`.

Triggers: `notify_registration_change` (on registrations) and `notify_tournament_progress`
(after `sync_snapshot` updates; errors are logged and never block a save).

## 4. Required migrations, in order

1. `20261228010000_tournament_notification_roster_status.sql` (earlier work, still unapplied)
2. `20261230010000_tournament_registration.sql`
3. `20261230020000_account_push_notifications.sql`

## 5. Files

Created:

- `supabase/migrations/20261230010000_tournament_registration.sql`, `20261230020000_account_push_notifications.sql`
- `supabase/tests/tournament-registration.test.mjs`
- `web/public/manifest.webmanifest`
- `web/src/lib/`: `registration.ts`, `accountPush.ts`, `registrationHooks.ts`, `rosterReconcile.ts`
- `web/src/components/`: `Join.css`, `ConfirmDialog.tsx`, `QrShare.tsx`, `NotificationEnrollment.tsx`, `PublicBracket.tsx`, `PlayerDetailsForm.tsx`, `RegistrationManager.tsx`
- `web/src/pages/`: `JoinTournament.tsx`, `TournamentDirectory.tsx`, `MyTournaments.tsx`, `tournamentRegistration.test.tsx`
- `docs/tournament-registration.md`

Modified:

- `supabase/functions/tournament-push/handler.ts`, `handler_test.ts`
- `web/public/tournament-push-worker.js`, `web/index.html`, `web/scripts/build-tdtv.mjs`
- `web/src/App.tsx`, `lib/auth.ts`, `lib/tournamentPush.ts`, `pages/Tournament.tsx`, `pages/ViewerLogin.tsx`
- `.github/workflows/deploy-pages.yml`, `deploy-watchtdtv.yml`

## 6. Authentication and permissions

- No new authentication system or account role. Any active account can participate.
- New tables have RLS enabled and no client grants; access is only through security-definer functions.
- Anonymous users can read public tournament cards, brackets and directories, and release a push endpoint.
- Management functions require tournament ownership and an active Director entitlement.
- Delivery claim/finish functions are `service_role` only.
- Return paths after sign-in are restricted to same-site paths.
- Sign-out detaches this device's push subscription.
- Abuse limits: 20 registrations per hour, 3 link requests per tournament, one test push per 30 seconds.
- Registrants' full names appear on the public bracket.

## 7. Notification infrastructure

The existing function, secrets, Vault entry, Cron job and VAPID keys are reused. The function
now also drains `participant_push_deliveries`. The service worker opens `/join/{code}`.

The TDTV build now needs `VITE_WEB_PUSH_PUBLIC_KEY` (the same public key already used by the
function). Add it as a GitHub Actions secret and to any other portal build environment.

## 8. Automated test results

| Check | Result |
| --- | --- |
| Database (PGlite) | 46 pass, 0 fail, 1 skipped |
| Concurrency on real local PostgreSQL | 40 simultaneous at capacity 16: 16 confirmed, 24 waitlisted; 10 repeats by one player: 1 row (one-off script, not committed) |
| Frontend (Vitest) | 516 pass, 2 fail |
| Service worker (`node --test`) | 2 pass |
| Edge Function (Deno) | 4 pass |
| Lint, type check | Clean |
| Builds: tdtv, directors, venue, players | All succeed |

The two frontend failures: `Navigation.test.tsx` (`window is not defined`, a file this work did not
change) and a 5-second timeout in `StandaloneTournamentRouting.test.tsx` that passed 10/10 when run
alone. Vitest also reports the `node:test` worker file as an empty suite.

All push tests use mocks or simulated database jobs. Not covered by automated tests: email
confirmation, real browser permission and subscription, account switching in a real browser,
QR scanning and printing, and live broadcast playback.

## 9. Physical-device testing (not done)

Use a test tournament and test accounts only.

1. Android (OnePlus, Chrome): scan the QR, create an account, confirm you return to the tournament,
   enable notifications, close the page, have the Director assign a table, wait up to two minutes.
2. iPhone/iPad: add to Home Screen, open from the icon, sign in, enable, repeat the closed-app test.
3. Two devices on one account both receive the alert.
4. Sign out, sign in as another account: the first account's alerts no longer arrive.
5. Reassign the table, send a final call and an announcement, tap "I'm On My Way".
6. Scan a printed Tournament, Venue and Director QR; open a legacy personal link.

## 10. Blockers and known limitations

- Portal deployment needs Cloudflare access, which was not available in the earlier deployment attempt.
- `venue.watchtdtv.com` failed a TLS handshake from the development environment in that attempt.
- The server does not edit the bracket. The Director's roster tab must be open before the draw so
  confirmed registrations are copied into the local roster.
- Updates are polled every 5 to 15 seconds, not pushed over Realtime.
- A session that expires without sign-out keeps its device subscription until another account visits.
- A player enrolled through both a legacy link and an account can receive two assignment alerts.
- Directors can send final calls and announcements, not custom per-player messages.
- Edge on Windows may be rejected: only FCM, Mozilla and Apple push endpoints are allowed.
- GitHub Pages serves deep links through `404.html` with an HTTP 404 status.
- Android native builds were not rebuilt or tested.
- No rendered screenshots were produced.

## 11. Deployment and rollback

**Do not push or merge to `main` before the migrations are applied:** `deploy-pages.yml`
publishes the TDTV build automatically. Check whether Cloudflare also builds portals from Git.

Pre-checks:

```sql
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'tournaments' and column_name in ('id', 'venue_id', 'name');

select to_regclass('public.venues'), to_regclass('public.viewer_profiles'),
  to_regclass('public.player_profiles'), to_regclass('public.tdtv_broadcasts');

select proname from pg_proc where pronamespace = 'public'::regnamespace
  and proname in ('director_server_entitled', 'tournament_participant_limit');
```

All tables and both functions must exist. Without `tournaments.venue_id`, Venue links list no
tournaments; resolve that before relying on them.

```powershell
npx supabase link --project-ref krzzosdfqsnanaffrbps
npx supabase migration list
```

**Do not run `supabase db push` against production.** On 2026-12-30 all three migrations in
section 4 were verified as installed and matching, but they and many older migrations are not
recorded in migration history, so a push would try to replay them.

```powershell
npx supabase functions deploy tournament-push --project-ref krzzosdfqsnanaffrbps --no-verify-jwt --use-api
gh secret set VITE_WEB_PUSH_PUBLIC_KEY
```

Then deploy the portals (push to `main` for TDTV Pages; your existing Cloudflare process for the
Director and Venue portals). Run section 9.

Rollback, in order:

1. Redeploy the previous portals and `tournament-push` function.
2. If alerts or saves misbehave, disable the new triggers:

```sql
drop trigger if exists notify_tournament_progress on public.tournaments;
drop trigger if exists notify_registration_change on public.tournament_registrations;
```

The new tables and functions are additive. Leave them in place so registrations are not lost.

## 12. Production readiness

**Not ready for production use.** It is ready for review and a controlled deployment with test
accounts. It becomes ready after the pre-checks pass, the deployment succeeds, and the
physical-device tests in section 9 pass, including at least one real closed-page push.
