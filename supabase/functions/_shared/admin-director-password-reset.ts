import { authenticatedUser, handleError, HttpError, methodCheck, response } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';

const userIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function adminDirectorPasswordResetHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      await authenticatedUser(env, fetcher, request);
      const base = env.get('SUPABASE_URL')?.trim();
      const key = env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
      const redirect = env.get('DIRECTOR_PASSWORD_RESET_REDIRECT_URL')?.trim();
      if (!base || !key || !redirect) throw new HttpError(503, 'Director password reset configuration is incomplete.');

      let destination: URL;
      try { destination = new URL(redirect); } catch { throw new HttpError(503, 'Invalid director password reset redirect.'); }
      if (destination.protocol !== 'https:' || destination.username || destination.password || destination.hash) {
        throw new HttpError(503, 'Invalid director password reset redirect.');
      }

      let body: unknown;
      try { body = await request.json(); } catch { throw new HttpError(400, 'Invalid password reset request.'); }
      if (!body || typeof body !== 'object' || !('userId' in body) || typeof body.userId !== 'string'
        || !userIdPattern.test(body.userId)) {
        throw new HttpError(400, 'Invalid director account.');
      }
      const userId = body.userId;
      const authorization = request.headers.get('authorization') ?? '';
      const verified = await fetcher(`${base}/rest/v1/rpc/admin_director_tier_details`, {
        method: 'POST',
        headers: { apikey: key, authorization, 'content-type': 'application/json' },
        body: JSON.stringify({ p_user_ids: [userId] })
      });
      if (verified.status === 403) throw new HttpError(403, 'Trusted platform administrator required.');
      if (!verified.ok) throw new HttpError(502, 'Unable to verify director account access.');
      const directors: unknown = await verified.json();
      if (!Array.isArray(directors) || directors.length !== 1 || directors[0]?.user_id !== userId) {
        throw new HttpError(404, 'Director account not found.');
      }

      const authUser = await fetcher(`${base}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
        headers: { apikey: key, authorization: `Bearer ${key}` }
      });
      if (authUser.status === 404) throw new HttpError(404, 'Director account not found.');
      if (!authUser.ok) throw new HttpError(502, 'Unable to verify the director email address.');
      const user: unknown = await authUser.json();
      const email = user && typeof user === 'object' && 'email' in user && typeof user.email === 'string'
        ? user.email.trim()
        : '';
      if (email.length > 254 || !emailPattern.test(email)) {
        throw new HttpError(502, 'The director account does not have a valid email address on file.');
      }

      const reset = await fetcher(`${base}/auth/v1/recover?redirect_to=${encodeURIComponent(destination.href)}`, {
        method: 'POST',
        headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ email })
      });
      if (!reset.ok) {
        console.error('[admin-director-password-reset] email request failed', { status: reset.status, userId });
        throw new HttpError(502, 'Unable to send the password reset email.');
      }
      return response(200, { success: true, email });
    } catch (error) {
      return handleError(error);
    }
  };
}
