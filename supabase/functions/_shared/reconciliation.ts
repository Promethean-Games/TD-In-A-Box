import { database, HttpError, required, stripe, stripeLivemode } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';

type Association = { user_id: string; stripe_customer_id: string; livemode: boolean };
type Subscription = {
  id: string;
  customer: string;
  status: string;
  livemode: boolean;
  current_period_start: number;
  current_period_end: number;
  cancel_at_period_end: boolean;
  cancel_at: number | null;
  canceled_at: number | null;
  latest_invoice: { paid: boolean; status: string } | string | null;
  items: { data: Array<{ price: { id: string } }> };
};
type StripeList = { data: Subscription[]; has_more: boolean };
type SyncEvent = { id: string; type: string; created: number; livemode: boolean; customer: string };

export async function customerByUser(env: Environment, fetcher: Fetch, userId: string): Promise<Association | null> {
  const rows = await database<Association[]>(env, fetcher,
    `stripe_customers?select=user_id,stripe_customer_id,livemode&user_id=eq.${encodeURIComponent(userId)}&limit=1`);
  return rows[0] ?? null;
}

export async function reconcileCustomer(
  env: Environment, fetcher: Fetch, customerId: string, event: SyncEvent | null, source: string
): Promise<string> {
  if (!/^cus_[a-zA-Z0-9]+$/.test(customerId)) throw new HttpError(400, 'Invalid customer.');
  const expectedMode = stripeLivemode(env);
  if (event && (event.livemode !== expectedMode || event.customer !== customerId)) {
    throw new HttpError(400, 'Stripe event mode or customer mismatch.');
  }
  const reserved = await database<Array<{ user_id: string; livemode: boolean; generation: number }>>(
    env, fetcher, 'rpc/stripe_reserve_sync', {
      method: 'POST', body: JSON.stringify({ p_customer_id: customerId, p_livemode: expectedMode })
    });
  if (reserved.length !== 1) throw new HttpError(404, 'Billing customer association not found.');
  const { user_id: userId, livemode, generation } = reserved[0];
  if (livemode !== expectedMode) throw new HttpError(400, 'Stripe mode mismatch.');
  const prices = {
    PRO_PLUS: required(env, 'STRIPE_PRO_PLUS_PRICE_ID'),
    VENUE: required(env, 'STRIPE_VENUE_PRICE_ID')
  };
  if (prices.PRO_PLUS === prices.VENUE) throw new HttpError(503, 'Billing price configuration is invalid.');
  const result: Array<Record<string, unknown>> = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const query = new URLSearchParams({ customer: customerId, status: 'all', limit: '100' });
    query.append('expand[]', 'data.latest_invoice');
    if (startingAfter) query.set('starting_after', startingAfter);
    const list = await stripe<StripeList>(env, fetcher, `subscriptions?${query}`);
    if (!Array.isArray(list.data) || typeof list.has_more !== 'boolean') throw new HttpError(502, 'Invalid Stripe subscription list.');
    for (const sub of list.data) {
      if (sub.customer !== customerId || sub.livemode !== livemode || sub.items?.data?.length !== 1) {
        throw new HttpError(409, 'Stripe subscription requires manual review.');
      }
      const price = sub.items.data[0]?.price?.id;
      const tier = price === prices.PRO_PLUS ? 'PRO_PLUS' : price === prices.VENUE ? 'VENUE' : null;
      if (!tier) throw new HttpError(409, 'Stripe subscription price is not configured.');
      if (!/^sub_[A-Za-z0-9]+$/.test(sub.id) || !Number.isInteger(sub.current_period_start)
        || !Number.isInteger(sub.current_period_end) || typeof sub.cancel_at_period_end !== 'boolean') {
        throw new HttpError(502, 'Invalid Stripe subscription.');
      }
      const paid = typeof sub.latest_invoice === 'object' && sub.latest_invoice !== null
        && sub.latest_invoice.paid === true && sub.latest_invoice.status === 'paid';
      result.push({
        id: sub.id, customer: sub.customer, livemode: sub.livemode, price_id: price, tier, status: sub.status,
        current_period_start: sub.current_period_start, current_period_end: sub.current_period_end,
        cancel_at_period_end: sub.cancel_at_period_end, cancel_at: sub.cancel_at, canceled_at: sub.canceled_at,
        entitled: (sub.status === 'active' && paid || sub.status === 'trialing') && sub.current_period_end > Date.now() / 1000
      });
    }
    if (!list.has_more) {
      return await database<string>(env, fetcher, 'rpc/stripe_apply_sync', {
        method: 'POST',
        body: JSON.stringify({ p_user_id: userId, p_customer_id: customerId, p_generation: generation, p_livemode: expectedMode,
          p_subscriptions: result, p_event: event, p_source: source })
      });
    }
    if (!list.data.length) throw new HttpError(502, 'Invalid Stripe subscription pagination.');
    startingAfter = list.data[list.data.length - 1].id;
  }
  throw new HttpError(409, 'Too many Stripe subscriptions to synchronize.');
}
