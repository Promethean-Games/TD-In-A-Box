# TDTV Admin Moderation Guide

## Available controls

The Moderation page reads broadcast state and moderation history from the existing Supabase moderation RPCs/tables. Actions require a reason and 3–1000 characters of administrative notes. “End current broadcast” uses the existing `TERMINATE` RPC action; channel restriction and broadcaster restriction are separate actions with corresponding restore controls.

The backend RPC verifies `public.is_platform_admin_user()`, resolves and locks the targeted broadcast row, writes the moderation state, updates the public directory, and inserts the server moderation audit record. The added audit trigger copies that record to `platform_admin_audit_events`. Do not test these actions against live sessions.

## Streaming limitation

The current viewer transport uses peer-to-peer WebRTC with Supabase Realtime signaling. Moderation prevents future publication/relay authorization and removes/restricts the directory entry, but it does not guarantee forced disconnection of an already-established peer-to-peer stream. An enforcement-capable media relay or server-controlled session revocation protocol is required for that guarantee.

The current moderation schema logs an action reason but does not store a separate reason code/notes field. The UI sends the selected reason and notes together as the reason text. A future schema change should separate those values while preserving prior audit history.

## Safe operating procedure

1. Verify the channel ID, broadcast UUID, and current session status.
2. Select the least broad action needed: end one broadcast, suspend a channel, or suspend a broadcaster.
3. Select an incident reason and enter factual administrative notes.
4. Confirm the action, refresh the moderation view, and verify the resulting status and audit entry.
5. Use restore actions only after confirming the restriction and intended scope.

If the moderation migration or RPC is unavailable, the page reports the error and does not fall back to local state.
