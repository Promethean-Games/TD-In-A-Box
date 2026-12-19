import { authenticatedUser, handleError, HttpError, methodCheck, required, response } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';
import { customerByUser, reconcileCustomer } from './reconciliation.ts';

export function adminDirectorReconcileHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      await authenticatedUser(env, fetcher, request);
      let payload: unknown;
      try { payload = await request.json(); } catch { throw new HttpError(400, 'Invalid request.'); }
      if (!payload || typeof payload !== 'object' || !('userId' in payload) || typeof payload.userId !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.userId)) {
        throw new HttpError(400, 'Invalid director account.');
      }
      const verified = await fetcher(`${required(env, 'SUPABASE_URL')}/rest/v1/rpc/admin_director_tier_details`, {
        method: 'POST',
        headers: {
          apikey: required(env, 'SUPABASE_SERVICE_ROLE_KEY'),
          authorization: request.headers.get('authorization') ?? '',
          'content-type': 'application/json'
        },
        body: JSON.stringify({ p_user_ids: [payload.userId] })
      });
      if (!verified.ok) throw new HttpError(403, 'Trusted platform administrator required.');
      const directors: unknown = await verified.json();
      if (!Array.isArray(directors) || directors.length !== 1 || directors[0]?.user_id !== payload.userId) {
        throw new HttpError(404, 'Director account not found.');
      }
      const customer = await customerByUser(env, fetcher, payload.userId);
      if (!customer) throw new HttpError(404, 'No billing customer exists for this account.');
      const result = await reconcileCustomer(env, fetcher, customer.stripe_customer_id, null, 'customer');
      return response(200, { result });
    } catch (error) {
      return handleError(error);
    }
  };
}
