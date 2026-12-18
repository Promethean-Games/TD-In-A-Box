import { authenticatedUser, database, handleError, HttpError, methodCheck, required, response, stripe, stripeLivemode } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';

export type PaidTier = 'PRO_PLUS' | 'VENUE';
type StripePrice = {
  id: string;
  active: boolean;
  livemode: boolean;
  type: string;
  currency: string;
  unit_amount: number | null;
  billing_scheme: string;
  recurring: { interval: string; interval_count: number; usage_type: string } | null;
};
export type VerifiedOffer = {
  tier: PaidTier;
  currency: string;
  unitAmount: number;
  interval: string;
  intervalCount: number;
  fingerprint: string;
};

export async function verifiedOffer(env: Environment, fetcher: Fetch, tier: PaidTier): Promise<{ offer: VerifiedOffer; priceId: string }> {
  const priceId = required(env, tier === 'PRO_PLUS' ? 'STRIPE_PRO_PLUS_PRICE_ID' : 'STRIPE_VENUE_PRICE_ID');
  if (priceId === required(env, tier === 'PRO_PLUS' ? 'STRIPE_VENUE_PRICE_ID' : 'STRIPE_PRO_PLUS_PRICE_ID')) {
    throw new HttpError(503, 'Billing price configuration is invalid.');
  }
  const price = await stripe<StripePrice>(env, fetcher, `prices/${encodeURIComponent(priceId)}`);
  const recurring = price.recurring;
  if (price.id !== priceId || !price.active || price.livemode !== stripeLivemode(env)
    || price.type !== 'recurring' || price.billing_scheme !== 'per_unit'
    || typeof price.unit_amount !== 'number' || !Number.isSafeInteger(price.unit_amount) || price.unit_amount <= 0
    || !/^[a-z]{3}$/.test(price.currency) || !recurring
    || !['day', 'week', 'month', 'year'].includes(recurring.interval)
    || !Number.isInteger(recurring.interval_count) || recurring.interval_count < 1
    || recurring.usage_type !== 'licensed') {
    throw new HttpError(503, 'This subscription price is unavailable.');
  }
  const input = JSON.stringify([tier, priceId, price.livemode, price.currency, price.unit_amount, recurring.interval, recurring.interval_count]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return {
    priceId,
    offer: { tier, currency: price.currency, unitAmount: price.unit_amount,
      interval: recurring.interval, intervalCount: recurring.interval_count, fingerprint }
  };
}

export function createPricingHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      const user = await authenticatedUser(env, fetcher, request);
      const [pro, venue, subscriptions] = await Promise.all([
        verifiedOffer(env, fetcher, 'PRO_PLUS'),
        verifiedOffer(env, fetcher, 'VENUE'),
        database<Array<{ tier: string; status: string; current_period_end: string | null }>>(env, fetcher,
          `stripe_subscriptions?select=tier,status,current_period_end&user_id=eq.${encodeURIComponent(user.id)}&order=updated_at.desc`)
      ]);
      return response(200, {
        offers: [pro.offer, venue.offer],
        checkoutEnabled: env.get('STRIPE_CHECKOUT_ENABLED')?.trim() === 'true',
        subscriptions
      });
    } catch (error) {
      return handleError(error);
    }
  };
}
