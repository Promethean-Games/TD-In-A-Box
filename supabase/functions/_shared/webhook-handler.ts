import { handleError, HttpError, required, response } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';
import { reconcileCustomer } from './reconciliation.ts';
import { verifyStripeSignature } from './stripe-signature.ts';

const handledEvents = new Set([
  'checkout.session.completed', 'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed', 'customer.subscription.created',
  'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.paid',
  'invoice.payment_failed', 'invoice.payment_action_required'
]);

export function createWebhookHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return response(405, { error: 'Method not allowed.' });
    try {
      const bytes = new Uint8Array(await request.arrayBuffer());
      const valid = await verifyStripeSignature(bytes, request.headers.get('stripe-signature'), required(env, 'STRIPE_WEBHOOK_SECRET'));
      if (!valid) throw new HttpError(400, 'Invalid Stripe signature.');
      let payload: unknown;
      try { payload = JSON.parse(new TextDecoder().decode(bytes)); }
      catch { throw new HttpError(400, 'Invalid webhook payload.'); }
      if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Invalid webhook event.');
      const event = payload as { id?: unknown; type?: unknown; created?: unknown; livemode?: unknown; data?: { object?: { customer?: unknown } } };
      if (typeof event.id !== 'string' || !/^evt_[a-zA-Z0-9]+$/.test(event.id)
        || typeof event.type !== 'string' || !Number.isInteger(event.created)
        || typeof event.livemode !== 'boolean') throw new HttpError(400, 'Invalid webhook event.');
      if (!handledEvents.has(event.type)) return response(200, { received: true });
      const rawCustomer = event.data?.object?.customer;
      const customer = typeof rawCustomer === 'string' ? rawCustomer
        : rawCustomer && typeof rawCustomer === 'object' && 'id' in rawCustomer ? rawCustomer.id : null;
      if (typeof customer !== 'string') throw new HttpError(400, 'Webhook customer is missing.');
      const result = await reconcileCustomer(env, fetcher, customer,
        { id: event.id, type: event.type, created: event.created as number, livemode: event.livemode, customer }, 'webhook');
      return response(200, { received: true, result });
    } catch (error) {
      return handleError(error);
    }
  };
}
