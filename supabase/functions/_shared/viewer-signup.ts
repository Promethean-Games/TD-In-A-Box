import { HttpError, methodCheck, response } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';

async function readRegistrationBody(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, 'Invalid registration request.');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > 4096) {
        await reader.cancel();
        throw new HttpError(413, 'Registration request is too large.');
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export function viewerSignupHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      const base = env.get('SUPABASE_URL')?.trim();
      const key = env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
      if (!base || !key) throw new HttpError(503, 'Viewer registration is not configured.');

      const contentLength = Number(request.headers.get('content-length') ?? 0);
      if (contentLength > 4096) throw new HttpError(413, 'Registration request is too large.');
      let raw: string;
      try {
        raw = await readRegistrationBody(request);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, 'Invalid registration request.');
      }
      let body: unknown;
      try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid registration request.'); }
      if (!body || typeof body !== 'object'
        || !('firstName' in body) || typeof body.firstName !== 'string'
        || !('lastName' in body) || typeof body.lastName !== 'string'
        || !('email' in body) || typeof body.email !== 'string'
        || !('password' in body) || typeof body.password !== 'string'
        || !('location' in body) || typeof body.location !== 'string') {
        throw new HttpError(400, 'Enter your name, email and password.');
      }
      const firstName = body.firstName.trim();
      const lastName = body.lastName.trim();
      const location = body.location.trim();
      const email = body.email.trim().toLowerCase();
      const password = body.password;
      if (firstName.length < 1 || firstName.length > 32 || lastName.length < 1 || lastName.length > 100
        || location.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        || password.length < 8 || new TextEncoder().encode(password).length > 72) {
        throw new HttpError(400, 'Enter valid profile details and a password of at least 8 characters (up to 72 bytes).');
      }

      const headers = { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' };
      const reservation = await fetcher(`${base}/rest/v1/rpc/reserve_viewer_signup`, {
        method: 'POST', headers, body: '{}'
      });
      if (!reservation.ok) throw new HttpError(503, 'Viewer registration is temporarily unavailable.');
      if (await reservation.json() !== true) throw new HttpError(429, 'Too many registration attempts. Please try again shortly.');

      const created = await fetcher(`${base}/auth/v1/admin/users`, {
        method: 'POST', headers,
        body: JSON.stringify({
          email, password, email_confirm: true,
          user_metadata: { portal_target: 'viewer', name: firstName, first_name: firstName, last_name: lastName, location }
        })
      });
      if (!created.ok) {
        console.error('[viewer-signup] account creation failed', { status: created.status });
        if (created.status === 422 || created.status === 409) {
          throw new HttpError(400, 'Unable to create the account. The email may already be in use.');
        }
        throw new HttpError(503, 'Unable to create the account. Please try again later.');
      }
      return response(200, { success: true });
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message });
      console.error('[viewer-signup] unexpected failure', error instanceof Error ? error.message : 'unknown error');
      return response(500, { error: 'Unable to create the viewer account.' });
    }
  };
}
