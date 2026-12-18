# TDTV broadcast moderation

## Deployment and rollback

No database deployment is performed by this change. After the existing bootstrap and
all prior migrations, an authorized operator can review and apply
`supabase/migrations/20261218010000_tdtv_broadcast_moderation.sql` in a staging
environment first. Deploy the migration before the web client: the new client fails
closed if the authorization RPC is unavailable. The bootstrap does not include
this incremental migration. `supabase/verify_tdtv_broadcast_moderation.sql` is a
read-only structural inspection, not proof of behavioral security.

To roll back, first roll back the web client, then run
`supabase/rollback_tdtv_broadcast_moderation.sql`. It disables enforcement and
removes the new RPCs and trigger, but deliberately retains the protected restriction
and audit tables and their data. Existing broadcast statuses are not reverted.
Reapplying the migration reactivates retained restrictions. Do not drop these tables
without a separate retention decision. Rollback makes moderation ineffective and
older clients do not honor restrictions. The original auth provisioning, profiles,
entitlements, existing RPC definitions and pre-existing data are not changed.

## Semantics and boundaries

The TDTV section of the admin console lists server publications, not local/demo
channels. Each action requires a reason and is performed transactionally through a
security-definer RPC that calls the existing trusted active, verified platform-admin
check, including the configured and confirmed Auth email. Audit records are written
in the same transaction. RLS and table grants prevent ordinary clients from reading
or modifying restrictions and restrict audit reads to trusted admins; privileged
database/service roles remain capable of modifying database data.

* **Interrupt** marks the publication interrupted and holds its channel.
* **Terminate** marks it ended and holds the channel. The existing lifecycle RPC
  prevents rescheduling that ended publication, including after channel restoration.
* **Suspend channel** holds the channel and interrupts its publication.
* **Revoke director** holds the account's broadcasting privilege across its
  publications and interrupts its active/scheduled publications. It does not alter
  the account, role, subscription, login, or other privileges.
* **Restore channel/director** removes only that restriction. It does not restart a
  broadcast; any other restriction still applies. The director must explicitly go
  live again. After a moderation shutdown, a full page reload may be required to
  discard the closed local relay before restarting.

The database guard checks both old and new channel on updates, so changing a channel
cannot bypass a hold, and serializes director restrictions against broadcast writes.
Existing owner, entitlement and lifecycle checks remain in force. A server-owned
authorization RPC additionally checks owner, LIVE status, entitlement, channel and
director restrictions. A compliant web host checks before relay setup, after
subscription, before each new viewer and source change, and every 10 seconds while
active. A denied, failed or five-second timed-out check closes its peer connections
and removes local stream access; sign-out also stops the retained relay. Polling and
browser scheduling are best effort: background throttling, network delays, a
suspended browser, and already-running operations prevent a strict shutdown SLA.

**This is not a server-enforced media kill switch.** The current Supabase Realtime
signaling channels and WebRTC peer-to-peer media are not a trusted media gateway.
A modified/old client can ignore polling or use alternate signaling, and established
P2P connections or local media references cannot be forcibly terminated by a
database update. Directory state is not proof that media stopped, and channel holds
apply to TDTV identifiers, not external streaming URLs. Do not promise immediate
or guaranteed media termination.

For enforceable termination, route all publishing and viewing through an
authenticated, server-controlled SFU/media ingress and egress, issue short-lived
channel-scoped credentials only after server authorization, revoke active sessions
and close all server media transports on moderation, and prevent direct P2P/alternate
ingest paths. Protect signaling with corresponding server-side authorization and
ensure clients cannot reach unrestricted alternative infrastructure.

## Staging checks before deployment

Using disposable test users and publications, run the read-only verification and
confirm RLS, function grants, and trigger installation. Exercise anonymous,
ordinary director, inactive/unverified/falsely provisioned admin, and trusted admin
sessions against every RPC and direct table read/write. Test each action and restore,
all channels of a revoked director, attempts to republish, change channel, restart
and heartbeat, stale concurrent writes and concurrent restriction changes. Verify
audit entries, actor and reason, failed-action atomicity, and audit write denial.
Test a live compliant host with active and newly joining viewers, auth loss, RPC
errors, timeouts, browser suspension, and restoration; separately demonstrate that
an unmodified established P2P transport cannot be forcibly controlled by SQL.
Test rollback and reapplication on a copy, including preserved audit and restrictions.
