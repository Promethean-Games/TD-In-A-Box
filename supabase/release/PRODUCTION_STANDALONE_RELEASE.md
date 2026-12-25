# Standalone match production release candidate

**Conditional candidate for an owner-operated test, not a public release or
authorization to deploy.** The owner confirms that pre-launch business data is
disposable; paid PITR and a full data restoration rehearsal are not required for
that reason. Preserve administrator access, authentication and infrastructure
configuration. Before attempting the transaction, verify the target, review
schema drift, and configure and test the PostgreSQL client and trusted TLS
certificate. The generator's fingerprints detect some drift; they do not
identify the project or prove full compatibility. Do not run `supabase db push`.

## Reconciliation

The read-only inspection found the candidate standalone and scheduling objects
absent from production; the migration ledger listed only `20261218050000`.
Earlier functionality exists without corresponding ledger entries. Production
has the tournament owner/admin policy, broadcast directory and entitlement
functions, the original tournament snapshot function, and administrator
configuration. The live directory function lacks `camera_available`. The
completed-tournament broadcast function exists, but its two historical lifecycle
triggers and the reject function do not.

The candidate applies these files **in this order**, not timestamp order:

1. `20261223010000_tdtv_live_camera_availability.sql`
2. `20261223020000_standalone_matches.sql`
3. `20261223060000_standalone_lifecycle_compatibility.sql`
4. `20261223030000_standalone_match_listing.sql`
5. `20261223040000_standalone_broadcast_initiation.sql`
6. `20261223050000_standalone_tournament_snapshots.sql`
7. `20261224010000_tdtv_event_schedule.sql`

The lifecycle compatibility file restores missing triggers after their functions
exist and before subsequent release operations. The snapshot migration renames
the existing save function and delegates STANDARD saves to it. The generator
places the migrations and their actual ledger entries in one transaction. It
does not mark earlier migrations applied. Public event links (`20261224020000`)
and environment administrator assignments (`20261224030000`) are excluded.
The release candidate removes Share Event controls; permanent links remain out
of scope. No Edge Function deployment was identified for this database release.

On 2026-12-24, an authenticated project listing identified
`krzzosdfqsnanaffrbps` as TDIAB Production. Read-only catalog queries confirmed
the six expected function fingerprints and the absent release objects, along
with an active, verified administrator profile linked to the confirmed
`info@promethean-games.com` Auth user and active administrator configuration.
The user was not currently banned. This does not test a real sign-in.

Recheck tables, function bodies and signatures, trigger definitions, policies
including expressions, ownership, grants, publication membership, and migration
history immediately before any release. Stop on drift; the generated preflight
is not a substitute for that review. Production's existing administrator
authorization must remain in force.

## Minimal recovery safeguards

The read-only `supabase backups list --project-ref krzzosdfqsnanaffrbps`
reported no listed backups and `pitr_enabled: false`. Neither paid PITR nor a
full historical-data recovery rehearsal is required for this controlled test.
Do not reset the database or modify platform configuration.

An access-restricted copy of the snapshot is at
`%LOCALAPPDATA%\TDIAB\Production-Recovery\catalog-20261224-e1b4c8ef`.
The catalog
records public function definitions, owners and ACLs, triggers, policies,
relations, columns, constraints, views, indexes and publication membership.
The administrator file records the existing account ID and configuration.
These are sensitive recovery references, not an executable schema dump or a
backup of Auth settings, secrets, Storage contents, or all PostgreSQL objects.
Protect these files; they are outside the repository but remain on this machine.

For a more complete schema capture, on an operator-controlled machine install
compatible PostgreSQL client tools and create an access-restricted directory. Use
the production dashboard's **direct** database connection details; independently
verify that the host is `db.krzzosdfqsnanaffrbps.supabase.co` and the selected
project is `krzzosdfqsnanaffrbps` before every remote write. Do not use a
connection string printed in logs. The following illustrates a protected,
password-prompted capture; set `$BackupDir` to the prepared secure directory
and `$env:PGSSLROOTCERT` to a trusted CA file first. If direct connectivity,
credentials, TLS verification, privileges, or output protection cannot be
established, stop.

```powershell
$env:PGSSLMODE = 'verify-full'
pg_dump -h db.krzzosdfqsnanaffrbps.supabase.co -p 5432 -U postgres -d postgres -W --schema-only --schema=public --file="$BackupDir\public-before.sql"
```

Check the exit code and protect the output. The current machine has no `pg_dump`
or `psql`; the catalog snapshot was obtained through read-only management API
queries instead. Record relevant Auth URL/provider settings and secret **names**
securely in the dashboard without printing or changing secret values. Verify
admin sign-in before deployment. If administrator access fails after a
successful commit, first inspect Auth, the same recorded user ID, profile and
active `platform_admin_config` using trusted database/dashboard access. Recover
only the matching pre-existing identity and authorization from the protected
capture through reviewed privileged operations; do not self-promote a new
account or run the staging administrator migration. No automatic admin repair
SQL has been validated.

## Candidate execution after prerequisites and separate authorization

Generate the candidate locally into a new protected file. This command makes no
database connection and refuses to overwrite an existing output:

```powershell
node supabase\release\prepare-standalone-production.mjs "$BackupDir\standalone-release.sql"
```

Review the resulting SQL, migration files, fingerprints and all replacements
against the freshly captured production catalog. Only after explicit production
authorization and verification of the direct host/project and TLS above, the
candidate database command is:

```powershell
psql -X -v ON_ERROR_STOP=1 -h db.krzzosdfqsnanaffrbps.supabase.co -p 5432 -U postgres -d postgres -W -f "$BackupDir\standalone-release.sql"
```

Check the exit status and re-query the ledger and objects. On SQL error the
transaction is rolled back; a connection loss during commit has an uncertain
outcome, so inspect the actual objects and ledger before doing anything else.
Never rerun or repair history blindly. Reconcile the incomplete historical ledger
separately before using normal migration automation.

Then deploy the reviewed director and TDTV builds with sharing controls disabled
using their production hosting procedures, and verify a STANDARD
tournament plus a standalone match, anonymous Guide access, live camera/audio,
private payout, winner confirmation, and manual broadcast termination. Preserve
the existing artifacts first. Do not push this branch casually: production
hosting may auto-deploy from `main`. The Pages API still reports legacy source
branch `gh-pages`, but the live `watchtdtv.com` HTML and referenced JS/CSS
match byte-for-byte the artifact from successful Actions run `51703620178`,
for `main` commit `54a25184efbee38fd26fb07ea5550b07612bff42`; that run's
deployment status names `https://watchtdtv.com/`. The `gh-pages` branch has
different older assets. The observed live publishing path is therefore
`.github\workflows\deploy-pages.yml`: push `main`, or manually dispatch it
for an already-pushed `main` commit. Do not change the Pages source or DNS.
The documented `tdiab-directors.pages.dev` and `app.watchtdtv.com` returned
identical HTML, though Cloudflare Git integration should still be confirmed in
its dashboard. Real WebRTC and Supabase Realtime behavior have not been
validated by PGlite.

After separate authorization and after committing only the reviewed release
changes to `main`, `git push origin main` triggers the TDTV workflow and is the
documented Cloudflare Git integration trigger for the director build.
`gh workflow run deploy-pages.yml --ref main` can rerun the TDTV workflow on an
already-pushed commit. Pushing `main` may also trigger other production
workflows; inspect them first and verify both deployed sites afterwards.

## Rollback status

If execution fails before commit, PostgreSQL's transaction rolls back the SQL
and ledger insertions. If it commits, the safest immediate mitigation is to
disable the standalone entry point and redeploy previously verified compatible
frontend artifacts while leaving additive schema and customer data intact.
Previous viewer artifacts must be checked for compatibility: the current
production Guide already expects a wrapper absent from the pre-release database.

**No reviewed post-commit database rollback SQL is available yet.** The directory
RPC changes return type and is dropped/recreated; other existing functions are
replaced or renamed, and lifecycle triggers are added. Exact rollback requires
capturing and reviewing the actual pre-release definitions, owners, ACLs,
policies and dependencies, accounting for writes made after release, and
rehearsing a targeted restore. Do not drop release tables, cascade dependencies,
remove ledger entries, or restore an old whole database over newer customer data.
For an owner-operated test with disposable data, the owner may accept this
limitation after confirming admin and configuration recovery; it remains a
blocker to claiming a fully rehearsed rollback or general public readiness.

## Signaling risk

The existing public relay signaling does not enforce exclusive server-side host
ownership. A party able to access the signaling session can interfere with
broadcast integrity. Restrict controlled tests to trusted participants and do
not advertise them as protected or private broadcasts; those precautions do not
enforce authorization. Resolve server-authoritative signaling and ownership
before relying on broadcast integrity for public availability.
