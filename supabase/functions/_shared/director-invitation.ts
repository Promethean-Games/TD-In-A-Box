import { authenticatedUser, corsHeaders, HttpError, methodCheck, response } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';

export function directorInvitationHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      await authenticatedUser(env, fetcher, request);
      const base = env.get('SUPABASE_URL')?.trim();
      const key = env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
      const redirect = env.get('DIRECTOR_INVITE_REDIRECT_URL')?.trim();
      if (!base || !key || !redirect) throw new HttpError(503, 'Director invitation configuration is incomplete.');
      let destination: URL;
      try { destination = new URL(redirect); } catch { throw new HttpError(503, 'Invalid director invitation redirect.'); }
      if (destination.protocol !== 'https:' || destination.username || destination.password || destination.hash) {
        throw new HttpError(503, 'Invalid director invitation redirect.');
      }
      const auth = request.headers.get('authorization') ?? '';
      const rpcHeaders = { apikey: key, authorization: auth, 'content-type': 'application/json' };
      const allowed = await fetcher(`${base}/rest/v1/rpc/is_platform_admin_user`, {
        method: 'POST', headers: rpcHeaders, body: '{}'
      });
      if (!allowed.ok) throw new HttpError(502, 'Unable to verify administrator access.');
      if (await allowed.json() !== true) throw new HttpError(403, 'Trusted platform administrator required.');

      let body: unknown;
      try { body = await request.json(); } catch { throw new HttpError(400, 'Invalid invitation request.'); }
      if (!body || typeof body !== 'object' || !('email' in body) || !('username' in body) || !('name' in body)
        || typeof body.email !== 'string' || typeof body.username !== 'string' || typeof body.name !== 'string') {
        throw new HttpError(400, 'Email, username, and name are required.');
      }
      const email = body.email.trim().toLowerCase();
      const username = body.username.trim().toLowerCase();
      const name = body.name.trim();
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        || !/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username) || name.length < 1 || name.length > 100) {
        throw new HttpError(400, 'Enter a valid email, name, and TD username.');
      }
      const invite = await fetcher(`${base}/auth/v1/invite?redirect_to=${encodeURIComponent(destination.href)}`, {
        method: 'POST',
        headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ email, data: { name, username, portal_target: 'directors', force_password_reset: true } })
      });
      if (!invite.ok) {
        console.error('[director-invitation] invitation request failed', { status: invite.status });
        throw new HttpError(502, 'Unable to send the invitation. The email or username may already be in use.');
      }
      const invited: unknown = await invite.json();
      if (!invited || typeof invited !== 'object' || !('id' in invited)
        || typeof invited.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(invited.id)) {
        throw new HttpError(502, 'The invitation was sent but its account could not be verified. Check the director directory before retrying.');
      }
      const audit = await fetcher(`${base}/rest/v1/rpc/admin_record_director_invitation`, {
        method: 'POST', headers: rpcHeaders, body: JSON.stringify({ p_user_id: invited.id })
      });
      if (!audit.ok) {
        console.error('[director-invitation] invitation audit failed', { status: audit.status, userId: invited.id });
        return response(200, { warning: 'Invitation sent, but its audit record could not be written. Contact support; do not resend.' });
      }
      return response(200, { success: true });
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message });
      console.error('[director-invitation] unexpected failure', error);
      return new Response(JSON.stringify({ error: 'Unable to complete the invitation request. Check the directory before retrying.' }), {
        status: 500, headers: corsHeaders
      });
    }
  };
}
