# Web release database deployment

This is an operator procedure, not authorization to deploy. Do not run these
commands against production without approval. Use a current backup and rehearse
on a production-shaped staging copy first. Stop on any unexpected result or
failed command; the SQL files are individually transactional but the entire
sequence is not one transaction.

The linked production project observed during the read-only inspection has the lobby and visitor
directory objects and the `20261226040000` visitor-manager function definition.
The exact roster-preservation replacement from `20261226030000` and its 128-player
limit are also present. Their migration ledger entries are absent. Do not replay
`20261226010000` or `20261226020000`, repair history, or use `supabase db push`.
Verify current effects again before deployment; ledger absence alone is not
evidence that a migration needs to be replayed.

## Read-only preflight

Run from the repository root with the Supabase CLI already linked to the
intended project:

```powershell
.\node_modules\.bin\supabase.cmd projects list
.\node_modules\.bin\supabase.cmd db query --linked "select version from supabase_migrations.schema_migrations where version in ('20261226010000','20261226020000','20261226030000','20261226040000','20261226050000','20261226060000') order by version"
.\node_modules\.bin\supabase.cmd db query --linked "select to_regclass('public.tdtv_lobby_config') as lobby, to_regprocedure('public.admin_list_visitors(text,text,integer,boolean,uuid)') as visitors, to_regclass('public.tdtv_channel_identities') as channel_identities, to_regclass('public.director_affiliations') as director_affiliations, public.tournament_participant_limit('BASIC') as basic, public.tournament_participant_limit('PRO') as pro, public.tournament_participant_limit('PRO_PLUS') as pro_plus, public.tournament_participant_limit('VENUE') as venue"
.\node_modules\.bin\supabase.cmd db query --linked "select to_regclass('public.director_access_grants') as director_grants, to_regprocedure('public.get_public_tdtv_event(text)') as optional_public_event"
.\node_modules\.bin\supabase.cmd db query --linked "select count(*) as invalid_rows from public.tdtv_broadcasts where owner_id is null or channel_id is null or channel_id <> btrim(channel_id) or length(btrim(channel_id)) not between 1 and 64 or lower(btrim(channel_id)) in ('channel-00-loop','channel-tdtv','channel-info') or channel_number is null or channel_number !~ '^[0-9]{1,12}$' or channel_number !~ '[1-9]'"
.\node_modules\.bin\supabase.cmd db query --linked "select count(*) as conflicting_ids from (select channel_id from public.tdtv_broadcasts group by channel_id having count(distinct owner_id)>1 or count(distinct channel_number::bigint)>1) q"
.\node_modules\.bin\supabase.cmd db query --linked "select count(*) as conflicting_numbers from (select channel_number::bigint from public.tdtv_broadcasts group by channel_number::bigint having count(distinct channel_id)>1) q"
.\node_modules\.bin\supabase.cmd db query --linked "select id, number, owner_type, owner_id from public.channels order by number"
```

Only run the two numeric-cast queries after `invalid_rows` is zero. Investigate
any conflicts, incompatible or ambiguous venue ownership, unexpected existing
objects, or function-definition drift before proceeding. The migrations contain
additional transactional precondition checks. Production inspection found seven
historical broadcasts using one valid identity and no `public.channels` rows;
these observations may change before deployment. The optional
`get_public_tdtv_event(text)` RPC was absent in production; the account
migration preserves that state rather than replaying its historical migration.
Public-event pages that depend on this RPC therefore remain unverified and
require separate schema reconciliation; this is distinct from existing
channel-number links. If the RPC is added later, its director eligibility
logic must also account for explicit director grants.

The account migration adds read-only trusted-admin Venues and Venue Managers
directory RPCs. Manager assignments show only `venue_ids` that match existing
venue records. It also extends comment eligibility to separately granted
director access, without making directory affiliation an authorization grant.

For the standalone deletion fix, verify the existing standalone match functions
and broadcast infrastructure are present. Deploy the deletion migration before
publishing its web client. Old standalone deletion requests are discarded from
the browser queue on the next sync; an existing server copy is then reloaded.
Directors must explicitly delete it again if deletion is still intended.

## Approved targeted execution

After approval and successful staging/preflight, run these individually in order.
The previously observed `20261226030000` and `20261226040000` effects are
already present; do not replay them. If their definitions have changed, review
the actual state rather than assuming the ledger tells the whole story.

```powershell
.\node_modules\.bin\supabase.cmd db query --linked --file .\supabase\migrations\20261226050000_tdtv_channel_identity.sql
.\node_modules\.bin\supabase.cmd db query --linked --file .\supabase\migrations\20261226060000_account_affiliations.sql
```

If those two migrations are already applied, do not replay them. After approval,
apply the additional standalone deletion migration separately:

```powershell
.\node_modules\.bin\supabase.cmd db query --linked --file .\supabase\migrations\20261226070000_delete_standalone_match.sql
```

These commands execute only the named SQL and do not reconcile the migration
ledger. Record each successful execution in the release log. Do not rerun
completed files blindly. Then deploy the affected Edge Function against the
same project, before enabling the new frontend:

```powershell
.\node_modules\.bin\supabase.cmd functions deploy player-registration --project-ref krzzosdfqsnanaffrbps --use-api
```

Publish the approved web commit through the existing
independent Cloudflare Pages Git integrations after database verification; see
`CLOUDFLARE_DEPLOYMENT_GUIDE.md` and `TDTV_DOMAIN_SETUP.md`.

## Post-deployment verification

```powershell
.\node_modules\.bin\supabase.cmd db query --linked "select public.tournament_participant_limit('BASIC') as basic, public.tournament_participant_limit('PRO') as pro, public.tournament_participant_limit('PRO_PLUS') as pro_plus, public.tournament_participant_limit('VENUE') as venue, to_regclass('public.tdtv_channel_identities') as registry, to_regclass('public.director_affiliations') as affiliations, to_regprocedure('public.resolve_tdtv_channel(text,text,text)') as resolver, to_regprocedure('public.list_my_tdtv_channels()') as channel_list"
.\node_modules\.bin\supabase.cmd db query --linked "select count(*) as broadcast_identity_mismatches from public.tdtv_broadcasts b left join public.tdtv_channel_identities c on c.channel_id=b.channel_id where c.id is null or c.number_key<>b.channel_number::bigint"
.\node_modules\.bin\supabase.cmd db query --linked "select tgname, tgenabled from pg_trigger where not tgisinternal and tgname in ('guard_lobby_broadcast_assignment','guard_tdtv_broadcast_identity','guard_venue_channel_identity','protect_tdtv_channel_identity','enforce_tournament_participant_limit') order by tgname"
.\node_modules\.bin\supabase.cmd db query --linked "select has_function_privilege('anon','public.resolve_tdtv_channel(text,text,text)','execute') as anon_can_allocate, has_function_privilege('authenticated','public.resolve_tdtv_channel(text,text,text)','execute') as authenticated_can_resolve"
```

Expected limits are 16, 32, 48, 128; mismatch count is zero; triggers are
enabled; anonymous allocation is false and authenticated execution is true.
Exercise the approved staging/manual checklist before starting a live event.

## Recovery

If a migration fails, its transaction rolls back; stop, retain the error and
recheck whether earlier files succeeded. Reverting the frontend to its prior
Cloudflare deployment does not undo database changes. Do not delete the channel
registry or reassign numbers as a rollback: newer broadcasts may already depend
on them. If a database rollback is needed, stop writes and use the verified
backup and a separately reviewed, data-preserving recovery plan.
