import { authenticatedUser, database, handleError, HttpError, methodCheck, response, stripe, stripeLivemode } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';
import { redirectUrl } from './redirects.ts';

type Customer = { stripe_customer_id: string; livemode: boolean };

export function createPortalHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      const returnUrl = redirectUrl(env, 'STRIPE_PORTAL_RETURN_URL',
        'https://app.watchtdtv.com/account?section=billing');
      const user = await authenticatedUser(env, fetcher, request);
      const customers = await database<Customer[]>(env, fetcher,
        `stripe_customers?select=stripe_customer_id,livemode&user_id=eq.${encodeURIComponent(user.id)}&limit=1`);
      if (customers.length !== 1 || !/^cus_[a-zA-Z0-9]+$/.test(customers[0].stripe_customer_id)) {
        throw new HttpError(404, 'No billing customer exists for this account.');
      }
      if (customers[0].livemode !== stripeLivemode(env)) throw new HttpError(409, 'Billing customer mode mismatch.');
      const params = new URLSearchParams({
        customer: customers[0].stripe_customer_id,
        return_url: returnUrl
      });
      const session = await stripe<{ url?: unknown }>(env, fetcher, 'billing_portal/sessions', params);
      if (typeof session.url !== 'string' || new URL(session.url).protocol !== 'https:') {
        throw new HttpError(502, 'Stripe returned an invalid billing portal URL.');
      }
      return response(200, { url: session.url });
    } catch (error) {
      return handleError(error);
    }
  };
}
