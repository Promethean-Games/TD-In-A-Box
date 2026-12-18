import { authenticatedUser, handleError, HttpError, methodCheck, response } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';
import { customerByUser, reconcileCustomer } from './reconciliation.ts';

export function createReconcileHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      const user = await authenticatedUser(env, fetcher, request);
      const customer = await customerByUser(env, fetcher, user.id);
      if (!customer) throw new HttpError(404, 'No billing customer exists for this account.');
      const result = await reconcileCustomer(env, fetcher, customer.stripe_customer_id, null, 'customer');
      return response(200, { result });
    } catch (error) {
      return handleError(error);
    }
  };
}
