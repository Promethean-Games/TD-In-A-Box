# Tournament Web Push

This feature requires the participant identity migration
`20261227020000_tournament_notification_identity.sql` followed by
`20261227030000_tournament_web_push.sql`, the `tournament-push` Edge Function,
matching VAPID keys in the function and portal builds, and a periodic dispatcher.
Do not deploy the partial feature before verifying the migration history and
testing a real push on an authorized device.

The local `20261228010000_tournament_notification_roster_status.sql` migration
adds director-only roster status for enrollment, queued jobs, push-service
acceptance, failures, and current acknowledgments. The interface polls these
states; it does not yet provide real-time acknowledgment updates. An enabled
subscription is not proof of device delivery.

Production inspection on 2026-12-27 found both notification migrations absent
from migration history even though their objects already existed. Their
definitions were compared with the migrations and the two matching history
entries were reconciled without replaying the SQL. Do not replay these `CREATE`
migrations against that production state.

Generate one VAPID key pair in a private terminal:

```powershell
npx --yes web-push@3.6.7 generate-vapid-keys
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

The second command generates the dispatcher secret. Store the outputs securely;
do not commit them, paste them into tickets, or put private values in `VITE_`
variables. Create the ignored local file `supabase\functions\.env.local` with:

```dotenv
WEB_PUSH_PUBLIC_KEY=<generated-public-key>
WEB_PUSH_PRIVATE_KEY=<generated-private-key>
WEB_PUSH_SUBJECT=mailto:<operations-email>
TOURNAMENT_PUSH_DISPATCH_SECRET=<generated-dispatcher-secret>
```

After review, configure the function and deploy it using:

```powershell
npx supabase secrets set --project-ref krzzosdfqsnanaffrbps --env-file supabase\functions\.env.local
npx supabase functions deploy tournament-push --project-ref krzzosdfqsnanaffrbps --no-verify-jwt --use-api
```

Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY` to hosted functions. The function must allow
anonymous invocation for private-token test requests; scheduled dispatch
requires the separate dispatcher secret. Test requests only queue a test for
the requesting player; they do not dispatch other players' queued jobs.

Set `VITE_WEB_PUSH_PUBLIC_KEY` to the same public key in each Director and Venue
portal build environment and deploy both portal builds over HTTPS. Existing
subscriptions require the same VAPID key pair; rotating keys requires a
subscription migration or re-enrollment strategy.

## Scheduling

The assignment trigger queues work; it does not call the function. Enable
`pg_cron`, `pg_net`, and Supabase Vault on the target project. Store the
dispatcher secret in Vault as `tournament_push_dispatch_secret` using the Vault
administration interface. Verify that exactly one Vault secret has that name.
After the function and migrations are deployed, an authorized database operator
can create the one-minute job:

```sql
select cron.schedule(
  'tournament-push-dispatch',
  '* * * * *',
  $job$
    select net.http_post(
      url := 'https://krzzosdfqsnanaffrbps.supabase.co/functions/v1/tournament-push',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body := jsonb_build_object(
        'action', 'dispatch',
        'secret', (select decrypted_secret from vault.decrypted_secrets
                   where name = 'tournament_push_dispatch_secret')
      )
    );
  $job$
);
```

Inspect `cron.job` before scheduling to avoid duplicate jobs. Review cron and
`net._http_response` failures without exposing secrets. Jobs expire after
15 minutes and temporary failures retry up to four attempts. Push-service
acceptance is not confirmation of delivery. The dispatcher rechecks
assignments immediately before sending, but cannot retract a push already
accepted by a push service.

Test with a private player QR on an authorized supported device: enable
notifications, send a test, close the page, then assign that player to a table
and wait for the next scheduled dispatch. On iOS, background Web Push requires a
supported iOS version and a Home Screen web app; validate installation and
enrollment on an actual device. This project has not yet verified that flow.
Unsubscribing removes this player's server-side subscription association; it
does not unsubscribe unrelated tournaments using the same browser worker.
The browser stores the private player link in its service worker's IndexedDB to
open the correct status page when a notification is tapped. It is not included
in the push payload. Browser data clearing removes that local link and requires
the player to enroll again.
