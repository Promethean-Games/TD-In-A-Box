import { HttpError, authenticatedUser, database, methodCheck, response } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';
import { redirectUrl } from './redirects.ts';

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > 4096) throw new HttpError(413, 'Registration request is too large.');
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'Invalid player registration request.');
  }
}

export function playerRegistrationHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      const caller = await authenticatedUser(env, fetcher, request);
      const callerProfiles = await database<Array<{ role: string; status: string }>>(
        env,
        fetcher,
        `profiles?select=role,status&id=eq.${encodeURIComponent(caller.id)}`
      );
      const callerProfile = callerProfiles[0];
      let directorAccess = callerProfile?.role === 'TD';
      if (callerProfile?.role === 'USER' && callerProfile.status === 'ACTIVE') {
        const grants = await database<Array<{ user_id: string }>>(
          env, fetcher, `director_access_grants?select=user_id&user_id=eq.${encodeURIComponent(caller.id)}`
        );
        directorAccess = grants.length > 0;
      }
      if (!callerProfile || !directorAccess || callerProfile.status !== 'ACTIVE') {
        throw new HttpError(403, 'Only active TD accounts can register tournament players.');
      }

      const body = await readJson(request);
      const tournamentId = typeof body.tournamentId === 'string' ? body.tournamentId.trim() : '';
      const playerId = typeof body.playerId === 'string' ? body.playerId.trim() : '';
      const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const universalProfileId = typeof body.universalProfileId === 'string'
        ? body.universalProfileId.trim()
        : '';

      if (!tournamentId || tournamentId.length > 100 || !playerId || playerId.length > 100
        || displayName.length < 1 || displayName.length > 100
        || email.length < 3 || email.length > 254
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new HttpError(400, 'Enter a player name and a valid email address.');
      }

      const existingProfiles = await database<Array<{ id: string; name: string; email: string }>>(
        env,
        fetcher,
        `profiles?select=id,name,email&email=ilike.${encodeURIComponent(email)}`
      );
      const existing = existingProfiles[0];
      let status = 'INVITED';
      let userId: string | null = null;
      let invited = false;

      if (existing) {
        userId = existing.id;
        status = 'LINKED';
      } else {
        const base = env.get('SUPABASE_URL')?.trim();
        const key = env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
        if (!base || !key) throw new HttpError(503, 'Player registration is not configured.');
        const redirect = redirectUrl(env, 'PLAYER_INVITE_REDIRECT_URL', 'https://players.watchtdtv.com');
        const nameParts = displayName.split(/\s+/);
        const firstName = nameParts.shift() ?? displayName;
        const lastName = nameParts.join(' ');
        const invite = await fetcher(`${base}/auth/v1/invite?redirect_to=${encodeURIComponent(redirect)}`, {
          method: 'POST',
          headers: {
            apikey: key,
            authorization: `Bearer ${key}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            email,
            data: {
              portal_target: 'players',
              name: displayName,
              first_name: firstName.slice(0, 32),
              last_name: lastName.slice(0, 100),
              universal_profile_id: universalProfileId || null,
              force_password_reset: true
            }
          })
        });
        if (!invite.ok) {
          console.error('[player-registration] invite failed', { status: invite.status });
          throw new HttpError(invite.status === 422 ? 400 : 503,
            invite.status === 422 ? 'That email address is already in use or invalid.' : 'Unable to send the player verification email.');
        }
        invited = true;
        const invitedUser = await invite.json().catch(() => null) as { id?: unknown } | null;
        if (invitedUser && typeof invitedUser.id === 'string') userId = invitedUser.id;
      }

      await database(
        env,
        fetcher,
        'tournament_player_accounts',
        {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({
            tournament_id: tournamentId,
            player_id: playerId,
            universal_profile_id: universalProfileId || null,
            user_id: userId,
            email,
            status,
            invited_at: new Date().toISOString(),
            claimed_at: status === 'LINKED' ? new Date().toISOString() : null
          })
        }
      );

      return response(200, {
        success: true,
        status,
        invited,
        userId,
        email
      });
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message });
      console.error('[player-registration] unexpected failure', error instanceof Error ? error.message : 'unknown error');
      return response(500, { error: 'Unable to register the player account.' });
    }
  };
}
