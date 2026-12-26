# TDTV lobby reconciliation

This is a review candidate, **not authorization to deploy**. The migration
`20261226010000_tdtv_lobby_reconciliation.sql` creates only the lobby singleton,
its default slides, RLS policy, grants and admin-save function when missing.
It preserves existing rows and a compatible existing function. It rejects
unexpected table definitions, policies and function definitions; equivalent
but differently formatted function bodies also stop the migration for review.
The table and function must have the same owner. No lifecycle or administrator
authorization function is changed.

The migration takes an `ACCESS EXCLUSIVE` lock on the lobby table until commit.
Schedule a short maintenance window and stop if lock acquisition times out.
Its explicit transaction includes the seed, checks and grants. An error rolls
back the entire migration. On commit it requests a PostgREST schema-cache
reload. It does not update the migration ledger. The
historical ledger remains incomplete; the new version will also remain absent
after the targeted procedure below. Do not use `supabase db push`, repair
history, or assume unrecorded migrations are safe to replay. Reconcile history
separately after catalog review.

## Preparation and read-only inspection

Use an operator-controlled machine with compatible `psql` and `pg_dump`, access
to the production direct database endpoint, and an access-restricted backup
directory. Verify the project identity independently in the Supabase dashboard
and check that the host is `db.krzzosdfqsnanaffrbps.supabase.co`. Configure a
trusted PostgreSQL CA file; stop if TLS verification, authentication, privileges,
backup protection or direct connectivity cannot be established. Do not put
passwords in shell history or command arguments. Keep inspection outputs and
backups private: the ledger, object owners and configuration may be sensitive.

In PowerShell, set `$BackupDir` to an existing protected directory and
`$env:PGSSLROOTCERT` to the trusted CA file, then run:

```powershell
$env:PGSSLMODE = 'verify-full'
.\node_modules\.bin\supabase.cmd projects list -o json
psql -X -v ON_ERROR_STOP=1 -h db.krzzosdfqsnanaffrbps.supabase.co -p 5432 -U postgres -d postgres -W -f supabase\release\tdtv-lobby-inspect.sql -o "$BackupDir\lobby-before.txt"
pg_dump -h db.krzzosdfqsnanaffrbps.supabase.co -p 5432 -U postgres -d postgres -W --schema-only --schema=public --file="$BackupDir\public-before-lobby.sql"
```

Check each exit code. The inspection file contains the exact pre- and
post-deployment catalog queries, including ledger, table, column, constraint,
policy, function privilege/fingerprint and lifecycle trigger checks. Review
its output; stop on unexpected drift. If the table already exists, preserve its
data before proceeding:

```powershell
pg_dump -h db.krzzosdfqsnanaffrbps.supabase.co -p 5432 -U postgres -d postgres -W --data-only --table=public.tdtv_lobby_config --file="$BackupDir\lobby-data-before.sql"
```

Verify the dump is complete and securely stored. If the table is absent, skip
that command and record its absence. Test the candidate against a production-like
staging catalog and real anonymous, authenticated, non-admin and platform-admin
accounts first. PGlite is not a substitute for PostgREST, Storage or real Auth.
Capture a recovery point appropriate to the deployment and confirm an operator
can restore it; a schema dump alone is not a database backup.

## Targeted deployment, only after separate approval

Recheck the project, host, TLS, backups and inspection immediately before the
write. From the repository root, run exactly this migration file; do not invoke
the migration runner:

```powershell
$env:PGOPTIONS = '-c lock_timeout=5s -c statement_timeout=60s'
psql -X -v ON_ERROR_STOP=1 -h db.krzzosdfqsnanaffrbps.supabase.co -p 5432 -U postgres -d postgres -W -f supabase\migrations\20261226010000_tdtv_lobby_reconciliation.sql
$result = $LASTEXITCODE
Remove-Item Env:\PGOPTIONS
if ($result -ne 0) { throw "Lobby reconciliation failed; inspect the database before any retry." }
```

Do not run this command if `PGOPTIONS` was already set for another purpose;
save and restore that value instead. On a SQL failure the transaction rolls
back. A lost connection during commit has an uncertain outcome: inspect the
actual objects and rows before any retry.

## Post-deployment verification

```powershell
psql -X -v ON_ERROR_STOP=1 -h db.krzzosdfqsnanaffrbps.supabase.co -p 5432 -U postgres -d postgres -W -f supabase\release\tdtv-lobby-inspect.sql -o "$BackupDir\lobby-after.txt"
```

Check its exit code. Compare the before and after reports: lifecycle and
administrator function fingerprints, owners, ACLs and lifecycle triggers
must be unchanged; ledger entries must be unchanged. The lobby table must
have four original columns and constraints, RLS, the public read policy,
anonymous/authenticated SELECT and no authenticated UPDATE privilege. The save
function must be security definer, have the expected search path and be
executable by authenticated but not anon. The singleton must contain at least
one slide. If it existed before, compare its complete data against the protected
data dump. Verify read access in the deployed viewer and Admin Portal without
editing slides. A real administrator save changes production data; perform it
only with separate authorization, preserving and restoring any intended content
through a separately reviewed procedure. Test anonymous/non-admin denial and
administrator saves on staging.

## Rollback

This is forward-only. Do not blindly drop the table or function: they may have
existed before deployment or acquired new edits afterwards. If a rollback is
necessary, first stop further lobby edits, capture the current data and inspect
both reports and backups. If either object existed before, prepare a reviewed
forward corrective migration that restores the prior definitions, grants,
policies and data without overwriting later edits. If both were newly created,
retain or export any subsequent edits and obtain separate approval for a
targeted removal. Verify the ledger remains untouched. Restore from the
protected recovery point only through an approved, tested recovery procedure;
neither the schema dump nor the data-only dump is an automatic rollback.
