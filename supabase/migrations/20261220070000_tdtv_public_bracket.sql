begin;

create or replace function public.get_tdtv_public_bracket(p_broadcast_id uuid)
returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'name', t.sync_snapshot->'name',
    'bracketGenerated', t.sync_snapshot->'bracketGenerated',
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', player->'id',
        'displayName', player->'displayName'
      )), '[]'::jsonb)
      from jsonb_array_elements(
        case when jsonb_typeof(t.sync_snapshot->'players') = 'array'
          then t.sync_snapshot->'players' else '[]'::jsonb end
      ) as player
    ),
    'matches', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', match->'id',
        'stage', match->'stage',
        'round', match->'round',
        'slot', match->'slot',
        'entrants', match->'entrants',
        'winnerId', match->'winnerId',
        'state', match->'state',
        'score', match->'result'->'score'
      )), '[]'::jsonb)
      from jsonb_array_elements(
        case when jsonb_typeof(t.sync_snapshot->'matches') = 'array'
          then t.sync_snapshot->'matches' else '[]'::jsonb end
      ) as match
    )
  )
  from public.tdtv_broadcast_directory d
  join public.tdtv_broadcasts b on b.broadcast_id = d.broadcast_id
  join public.tournaments t on t.id::text = b.tournament_id and t.owner_id = b.owner_id
  where d.broadcast_id = p_broadcast_id
    and d.status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED')
    and b.status in ('SCHEDULED', 'STANDBY', 'LIVE', 'INTERRUPTED')
    and t.sync_deleted_at is null
    and t.sync_snapshot is not null;
$$;

revoke all on function public.get_tdtv_public_bracket(uuid) from public, anon, authenticated;
grant execute on function public.get_tdtv_public_bracket(uuid) to anon, authenticated;

commit;
