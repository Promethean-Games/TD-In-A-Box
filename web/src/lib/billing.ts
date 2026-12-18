import { supabase } from '@/lib/supabase';
import type { ConversionPage, ConversionFeature } from '@/lib/conversionAnalytics';

type BillingFunction = 'create-checkout-session' | 'create-customer-portal-session' | 'reconcile-stripe-subscription' | 'subscription-pricing';

export interface VerifiedOffer {
  tier: 'PRO_PLUS' | 'VENUE';
  currency: string;
  unitAmount: number;
  interval: 'day' | 'week' | 'month' | 'year';
  intervalCount: number;
  fingerprint: string;
}
export interface BillingPricing {
  offers: VerifiedOffer[];
  checkoutEnabled: boolean;
  subscriptions: Array<{ tier: string; status: string; current_period_end: string | null }>;
}

async function callBilling(name: BillingFunction, body: Record<string, string> = {}): Promise<unknown> {
  if (!supabase) throw new Error('Billing is unavailable because authentication is not configured.');
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    if (error.context instanceof Response) {
      const response = error.context;
      if (response.status === 503) throw new Error('Checkout or billing is currently unavailable.');
      const details: unknown = await response.json().catch(() => null);
      if (details && typeof details === 'object' && 'error' in details && typeof details.error === 'string') {
        throw new Error(details.error);
      }
    }
    throw new Error('Unable to contact billing. Please try again.');
  }
  return data;
}

export async function loadBillingPricing(): Promise<BillingPricing> {
  const data = await callBilling('subscription-pricing');
  if (!data || typeof data !== 'object' || !('offers' in data) || !Array.isArray(data.offers)
    || !('checkoutEnabled' in data) || typeof data.checkoutEnabled !== 'boolean'
    || !('subscriptions' in data) || !Array.isArray(data.subscriptions)) {
    throw new Error('Verified subscription pricing is unavailable.');
  }
  const offers: VerifiedOffer[] = [];
  for (const offer of data.offers as unknown[]) {
    if (!offer || typeof offer !== 'object' || !('tier' in offer) || (offer.tier !== 'PRO_PLUS' && offer.tier !== 'VENUE')
      || !('currency' in offer) || typeof offer.currency !== 'string' || !/^[a-z]{3}$/.test(offer.currency)
      || !('unitAmount' in offer) || typeof offer.unitAmount !== 'number' || !Number.isSafeInteger(offer.unitAmount) || offer.unitAmount <= 0
      || !('interval' in offer) || (offer.interval !== 'day' && offer.interval !== 'week' && offer.interval !== 'month' && offer.interval !== 'year')
      || !('intervalCount' in offer) || typeof offer.intervalCount !== 'number' || !Number.isInteger(offer.intervalCount) || offer.intervalCount < 1
      || !('fingerprint' in offer) || typeof offer.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(offer.fingerprint)) {
      throw new Error('Verified subscription pricing is unavailable.');
    }
    offers.push({ tier: offer.tier, currency: offer.currency, unitAmount: offer.unitAmount,
      interval: offer.interval, intervalCount: offer.intervalCount, fingerprint: offer.fingerprint });
  }
  if (offers.length !== 2 || new Set(offers.map((offer) => offer.tier)).size !== 2) throw new Error('Verified subscription pricing is unavailable.');
  const subscriptions: BillingPricing['subscriptions'] = [];
  for (const item of data.subscriptions as unknown[]) {
    if (!item || typeof item !== 'object' || !('tier' in item) || typeof item.tier !== 'string'
      || !('status' in item) || typeof item.status !== 'string'
      || !('current_period_end' in item) || (item.current_period_end !== null && typeof item.current_period_end !== 'string')) {
      throw new Error('Unable to verify subscription status.');
    }
    subscriptions.push({ tier: item.tier, status: item.status, current_period_end: item.current_period_end });
  }
  return { offers, checkoutEnabled: data.checkoutEnabled, subscriptions };
}

export async function openBilling(name: 'create-checkout-session' | 'create-customer-portal-session', offer?: VerifiedOffer,
  origin: { page: ConversionPage; feature: ConversionFeature } = { page: 'account', feature: 'pricing' }): Promise<void> {
  if (name === 'create-checkout-session' && !offer) throw new Error('Verified pricing is required before checkout.');
  const data = await callBilling(name, offer ? { tier: offer.tier, offerFingerprint: offer.fingerprint, page: origin.page, feature: origin.feature } : {});
  if (!data || typeof data !== 'object' || !('url' in data) || typeof data.url !== 'string') {
    throw new Error('Billing did not return a valid destination.');
  }
  const url = new URL(data.url);
  if (url.protocol !== 'https:') throw new Error('Billing returned an unsafe destination.');
  window.location.assign(url.href);
}

export async function reconcileBilling(): Promise<void> {
  await callBilling('reconcile-stripe-subscription');
}
