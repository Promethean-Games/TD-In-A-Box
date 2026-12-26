begin;

create or replace function public.admin_list_visitors(
  p_search text default '', p_role text default '', p_page integer default 0,
  p_desc boolean default false, p_user_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = public, auth, pg_temp as $$
declare
  result jsonb;
begin
  if not public.is_platform_admin_user() then raise exception 'Trusted platform administrator required.'; end if;
  if p_page is null or p_page < 0 or p_page > 100000 or p_role not in ('', 'TD', 'VISITOR', 'VENUE_MANAGER')
    or length(coalesce(p_search, '')) > 200 then raise exception 'Invalid visitor filter.'; end if;
  with matching as (
    select v.user_id, v.first_name, v.last_name, v.created_at, p.email, p.status,
      p.role = 'TD' as is_director, p.role = 'VENUE_ADMIN' as is_venue_manager,
      nullif(to_jsonb(u)->>'last_sign_in_at', '') as last_sign_in,
      (select count(*) from public.tdtv_comments c where c.author_id = v.user_id) as comment_count
    from public.viewer_profiles v join public.profiles p on p.id = v.user_id
      join auth.users u on u.id = v.user_id
    where (p_user_id is null or v.user_id = p_user_id)
      and (p_role in ('', 'VISITOR') or (p_role = 'TD' and p.role = 'TD')
        or (p_role = 'VENUE_MANAGER' and p.role = 'VENUE_ADMIN'))
      and (coalesce(btrim(p_search), '') = '' or
        position(lower(btrim(p_search)) in lower(v.first_name || ' ' || v.last_name)) > 0 or
        position(lower(btrim(p_search)) in lower(p.email)) > 0)
  ), page_rows as (
    select * from matching
    order by case when not coalesce(p_desc, false) then lower(first_name || ' ' || last_name) end asc,
      case when coalesce(p_desc, false) then lower(first_name || ' ' || last_name) end desc, user_id
    limit 25 offset (p_page * 25)
  )
  select jsonb_build_object('total', (select count(*) from matching),
    'rows', coalesce((select jsonb_agg(to_jsonb(page_rows)) from page_rows), '[]'::jsonb)) into result;
  return result;
end;
$$;
revoke all on function public.admin_list_visitors(text, text, integer, boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_list_visitors(text, text, integer, boolean, uuid) to authenticated;

commit;
