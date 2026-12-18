-- Read-only checks; run after applying the migration in a non-production environment.
select tier, public.tournament_participant_limit(tier) as participant_limit
from unnest(enum_range(null::public.subscription_tier)) as tiers(tier)
order by tier;

select c.relname as table_name, t.tgname as trigger_name, t.tgenabled
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and t.tgname in ('enforce_tournament_payout_limit', 'enforce_tournament_participant_limit')
  and not t.tgisinternal
order by c.relname;
