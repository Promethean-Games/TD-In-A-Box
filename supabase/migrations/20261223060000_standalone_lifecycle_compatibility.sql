begin;

-- Older production installations may have the lifecycle functions without
-- their triggers. Do not replace an existing, differently configured trigger.
do $$
declare
  item record;
  existing record;
begin
  for item in
    select * from (values
      ('public.tournaments', 'end_completed_tournament_broadcast', 'public.end_completed_tournament_broadcast()',
       21, 'status', 'create trigger end_completed_tournament_broadcast after insert or update of status on public.tournaments for each row execute function public.end_completed_tournament_broadcast()'),
      ('public.tdtv_broadcasts', 'reject_completed_tournament_broadcast', 'public.reject_completed_tournament_broadcast()',
       23, null, 'create trigger reject_completed_tournament_broadcast before insert or update on public.tdtv_broadcasts for each row execute function public.reject_completed_tournament_broadcast()')
    ) as triggers(table_name, trigger_name, function_name, trigger_type, column_name, statement)
  loop
    select t.tgfoid, t.tgenabled, t.tgtype, t.tgattr::text as columns,
      t.tgqual is null as unconditional, t.tgnargs into existing
    from pg_trigger t
    where t.tgrelid = item.table_name::regclass
      and t.tgname = item.trigger_name and not t.tgisinternal;
    if not found then
      execute item.statement;
    elsif existing.tgfoid <> item.function_name::regprocedure
      or existing.tgenabled not in ('O', 'A')
      or existing.tgtype <> item.trigger_type or not existing.unconditional or existing.tgnargs <> 0
      or existing.columns <> coalesce((select a.attnum::text from pg_attribute a
        where a.attrelid = item.table_name::regclass and a.attname = item.column_name and not a.attisdropped), '') then
      raise exception 'Unexpected or disabled lifecycle trigger %.%', item.table_name, item.trigger_name;
    end if;
  end loop;
end;
$$;

commit;
