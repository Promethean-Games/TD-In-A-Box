-- Operator-controlled rollback. Preserves restriction and audit data, but disables enforcement.
-- Do not run until the corresponding client has been rolled back or made compatible.
begin;
drop trigger if exists guard_tdtv_moderation on public.tdtv_broadcasts;
drop function if exists public.guard_tdtv_moderation();
drop function if exists public.authorize_tdtv_live_relay(text);
drop function if exists public.admin_list_tdtv_moderation();
drop function if exists public.admin_moderate_tdtv_broadcast(uuid, text, text);
commit;
