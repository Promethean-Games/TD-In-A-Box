import { authenticatedUser, database, handleError, HttpError, methodCheck, required, response, stripe, stripeLivemode } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';
import { customerByUser } from './reconciliation.ts';
import { verifiedOffer } from './pricing.ts';
import { redirectUrl } from './redirects.ts';

type Attempt = { attempt_id: string; tier: string; created_at: string; stripe_session_id: string | null };
type StripeCustomer = { id: string; livemode: boolean };
type Profile = { tier: string };
type CheckoutSession = { id: string; url: string | null; status: string; customer: string; livemode: boolean; payment_status: string };

export function createCheckoutHandler(env: Environment, fetcher: Fetch) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      if (env.get('STRIPE_CHECKOUT_ENABLED')?.trim() !== 'true') {
        throw new HttpError(503, 'Checkout is disabled.');
      }
      required(env, 'STRIPE_WEBHOOK_SECRET');
      const successUrl = redirectUrl(env, 'STRIPE_CHECKOUT_SUCCESS_URL',
        'https://app.watchtdtv.com/account?section=billing&checkout=success');
      const cancelUrl = redirectUrl(env, 'STRIPE_CHECKOUT_CANCEL_URL',
        'https://app.watchtdtv.com/account?section=billing&checkout=canceled');
      const user = await authenticatedUser(env, fetcher, request);
      let payload: unknown;
      try { payload = await request.json(); } catch { throw new HttpError(400, 'Invalid request.'); }
      if (!payload || typeof payload !== 'object' || !('tier' in payload)
        || (payload.tier !== 'PRO_PLUS' && payload.tier !== 'VENUE')) throw new HttpError(400, 'Invalid subscription tier.');
      const page = 'page' in payload && typeof payload.page === 'string'
        && ['dashboard', 'tournament', 'account', 'navigation'].includes(payload.page) ? payload.page : 'account';
      const feature = 'feature' in payload && typeof payload.feature === 'string'
        && ['general', 'instant_replay', 'broadcast', 'branding', 'sponsors', 'multi_camera', 'templates', 'formats', 'pricing'].includes(payload.feature)
        ? payload.feature : 'pricing';
      const recordCheckout = async (sessionId: string) => {
        await database<unknown>(env, fetcher, 'rpc/record_checkout_started', {
          method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_session_id: sessionId, p_page: page, p_feature: feature })
        });
      };
      if (!('offerFingerprint' in payload) || typeof payload.offerFingerprint !== 'string'
        || !/^[0-9a-f]{64}$/.test(payload.offerFingerprint)) throw new HttpError(400, 'A verified offer is required.');
      const { priceId: price, offer } = await verifiedOffer(env, fetcher, payload.tier);
      if (offer.fingerprint !== payload.offerFingerprint) {
        throw new HttpError(409, 'The subscription offer changed. Refresh pricing before continuing.');
      }
      const livemode = stripeLivemode(env);
      const reservations = await database<Attempt[]>(env, fetcher, 'rpc/stripe_reserve_checkout', {
        method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_tier: payload.tier })
      });
      if (reservations.length !== 1 || !reservations[0].attempt_id) throw new HttpError(409, 'Checkout attempt is unavailable.');
      let attempt = reservations[0];
      let customer = await customerByUser(env, fetcher, user.id);
      if (!customer) {
        const profiles = await database<Profile[]>(env, fetcher,
          `profiles?select=tier&id=eq.${encodeURIComponent(user.id)}&limit=1`);
        if (profiles.length !== 1) throw new HttpError(409, 'Profile is required for billing.');
        const params = new URLSearchParams({ 'metadata[supabase_user_id]': user.id });
        if (user.email) params.set('email', user.email);
        const created = await stripe<StripeCustomer>(env, fetcher, 'customers', params, `customer-${attempt.attempt_id}`);
        if (!/^cus_[A-Za-z0-9]+$/.test(created.id) || created.livemode !== livemode) {
          throw new HttpError(502, 'Invalid Stripe customer.');
        }
        await database<unknown>(env, fetcher, 'stripe_customers?on_conflict=user_id', {
          method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
          body: JSON.stringify({ user_id: user.id, stripe_customer_id: created.id,
            livemode, baseline_tier: profiles[0].tier })
        });
        customer = await customerByUser(env, fetcher, user.id);
        if (!customer || customer.stripe_customer_id !== created.id) throw new HttpError(409, 'Billing customer association conflict.');
      }
      if (customer.livemode !== livemode) throw new HttpError(409, 'Billing customer mode mismatch.');
      const query = new URLSearchParams({ customer: customer.stripe_customer_id, status: 'all', limit: '100' });
      const existing = await stripe<{ data: Array<{ status: string }>; has_more: boolean }>(
        env, fetcher, `subscriptions?${query}`);
      if (!Array.isArray(existing.data) || typeof existing.has_more !== 'boolean') {
        throw new HttpError(502, 'Invalid Stripe subscription list.');
      }
      if (existing.has_more || existing.data.some((subscription) =>
        !['canceled', 'incomplete_expired'].includes(subscription.status))) {
        throw new HttpError(409, 'An existing subscription must be managed through the billing portal.');
      }
      if (attempt.stripe_session_id) {
        const previous = await stripe<CheckoutSession>(env, fetcher, `checkout/sessions/${encodeURIComponent(attempt.stripe_session_id)}`);
        if (previous.id !== attempt.stripe_session_id || previous.customer !== customer.stripe_customer_id || previous.livemode !== livemode) {
          throw new HttpError(409, 'Previous checkout requires manual review.');
        }
        if (previous.status === 'open' && attempt.tier === payload.tier
          && previous.url && new URL(previous.url).protocol === 'https:') {
          const items = await stripe<{ data: Array<{ price: { id: string }; quantity: number }>; has_more: boolean }>(
            env, fetcher, `checkout/sessions/${encodeURIComponent(previous.id)}/line_items?limit=2`);
          if (items.has_more || items.data?.length !== 1 || items.data[0].price?.id !== price || items.data[0].quantity !== 1) {
            throw new HttpError(409, 'Existing checkout price changed. Contact support before continuing.');
          }
          await recordCheckout(previous.id);
          return response(200, { url: previous.url });
        }
        if (previous.status === 'open' && attempt.tier !== payload.tier) {
          const expired = await stripe<CheckoutSession>(env, fetcher,
            `checkout/sessions/${encodeURIComponent(attempt.stripe_session_id)}/expire`, new URLSearchParams(),
            `expire-checkout-${attempt.attempt_id}`);
          if (expired.id !== previous.id || expired.customer !== customer.stripe_customer_id
            || expired.livemode !== livemode || expired.status !== 'expired') {
            throw new HttpError(409, 'Previous checkout could not be safely expired.');
          }
        } else if (previous.status !== 'expired') {
          throw new HttpError(409, 'Previous checkout requires manual review.');
        }
        const replacement = await database<Attempt[]>(env, fetcher, 'rpc/stripe_replace_checkout', {
          method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_attempt_id: attempt.attempt_id,
            p_session_id: previous.id, p_tier: payload.tier })
        });
        if (replacement.length !== 1) throw new HttpError(409, 'Checkout attempt changed; please retry.');
        attempt = replacement[0];
      }
      if (attempt.tier !== payload.tier) throw new HttpError(409, 'An existing checkout attempt requires resolution before changing plans.');
      if (!Number.isFinite(Date.parse(attempt.created_at))
        || Date.now() - Date.parse(attempt.created_at) > 20 * 60 * 60 * 1000) {
        throw new HttpError(409, 'Unresolved checkout attempt requires manual review.');
      }
      const params = new URLSearchParams({
        mode: 'subscription',
        customer: customer.stripe_customer_id,
        client_reference_id: user.id,
        'subscription_data[metadata][supabase_user_id]': user.id,
        'line_items[0][price]': price,
        'line_items[0][quantity]': '1',
        success_url: successUrl,
        cancel_url: cancelUrl
      });
      const session = await stripe<CheckoutSession>(env, fetcher, 'checkout/sessions', params, `checkout-${attempt.attempt_id}`);
      if (!/^cs_[A-Za-z0-9_]+$/.test(session.id) || session.customer !== customer.stripe_customer_id
        || session.livemode !== livemode || session.status !== 'open'
        || typeof session.url !== 'string' || new URL(session.url).protocol !== 'https:') {
        throw new HttpError(502, 'Stripe returned an invalid checkout URL.');
      }
      const updated = await database<Array<{ attempt_id: string }>>(env, fetcher,
        `stripe_checkout_attempts?user_id=eq.${encodeURIComponent(user.id)}&attempt_id=eq.${encodeURIComponent(attempt.attempt_id)}`, {
          method: 'PATCH', headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ stripe_session_id: session.id })
        });
      if (updated.length !== 1) throw new HttpError(409, 'Checkout attempt changed; please retry.');
      await recordCheckout(session.id);
      return response(200, { url: session.url });
    } catch (error) {
      return handleError(error);
    }
  };
}
