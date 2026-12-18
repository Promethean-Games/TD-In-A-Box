import { getTierLimits, getTournamentPlayerLimit, type SubscriptionTier } from '@/lib/subscription';
import type { BillingPricing, VerifiedOffer } from '@/lib/billing';
import './DirectorWelcomeModal.css';

const plans: { tier: SubscriptionTier; name: string; features: string }[] = [
  { tier: 'BASIC', name: 'Basic', features: 'Single and double elimination, live match control and payouts.' },
  { tier: 'PRO', name: 'Pro', features: 'Advanced formats, templates and local broadcasting.' },
  { tier: 'PRO_PLUS', name: 'Pro+', features: 'Instant replay, TDTV publishing, branding and multi-camera support.' },
  { tier: 'VENUE', name: 'Venue', features: 'Pro+ features plus venue administration and staff accounts.' }
];

function formatPrice(offer: VerifiedOffer): string {
  const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency: offer.currency.toUpperCase() });
  const digits = ['isk', 'ugx'].includes(offer.currency) ? 2 : formatter.resolvedOptions().maximumFractionDigits;
  if (digits === undefined) throw new Error('Currency formatting is unavailable.');
  const interval = offer.intervalCount === 1 ? offer.interval : `${offer.intervalCount} ${offer.interval}s`;
  return `${formatter.format(offer.unitAmount / 10 ** digits)} / ${interval}`;
}

export default function PlanComparison({ current, busy, pricing, pricingError, onCheckout, onManage }: {
  current: SubscriptionTier;
  busy: boolean;
  pricing: BillingPricing | null;
  pricingError: string | null;
  onCheckout: (tier: 'PRO_PLUS' | 'VENUE') => void;
  onManage: () => void;
}) {
  const rank = plans.findIndex((plan) => plan.tier === current);
  return (
    <div>
      <h2>Compare plans</h2>
      <p>Basic is free. Paid prices are verified against Stripe before checkout.</p>
      {pricingError && <p role="alert">Pricing unavailable: {pricingError} Checkout is disabled.</p>}
      {!pricing && !pricingError && <p role="status">Loading verified pricing…</p>}
      {pricing && !pricing.checkoutEnabled && <p>Checkout is currently unavailable.</p>}
      {pricing?.subscriptions.map((subscription, index) => (
        <p key={`${subscription.tier}-${index}`}>Subscription: {subscription.tier.replace('_', '+')} · {subscription.status.replace(/_/g, ' ')}</p>
      ))}
      <div className="billing-plan-grid">
        {plans.map((plan, index) => {
          const limits = getTierLimits(plan.tier);
          const offer = pricing?.offers.find((entry) => entry.tier === plan.tier);
          return (
            <article key={plan.tier} className={`billing-plan-card ${current === plan.tier ? 'active' : ''}`}>
              <div className="billing-plan-copy">
                <strong>{plan.name} {plan.tier === 'PRO_PLUS' && rank < 2 && <span> · Recommended</span>}</strong>
                {current === plan.tier && <span>Current plan</span>}
                {plan.tier === 'BASIC' && <span>Free</span>}
                {offer && <span>{formatPrice(offer)} recurring</span>}
                <span>{plan.features}</span>
                <span>{getTournamentPlayerLimit(plan.tier)} participants per tournament</span>
                <span>{limits.activeTournaments === null ? 'Venue-defined' : limits.activeTournaments} active tournaments</span>
                <span>{limits.savedTournamentRecords === null ? 'Venue-defined' : limits.savedTournamentRecords} saved tournament records</span>
                <span>{limits.templates === null ? 'Venue-defined' : limits.templates} templates</span>
              </div>
              {(plan.tier === 'PRO_PLUS' || plan.tier === 'VENUE') && index > rank && (
                <button className="director-gold-button" disabled={busy || (current === 'BASIC' && (!offer || !pricing?.checkoutEnabled))}
                  onClick={() => {
                    if (current === 'BASIC' && (plan.tier === 'PRO_PLUS' || plan.tier === 'VENUE')) onCheckout(plan.tier);
                    else onManage();
                  }}>
                  {current === 'BASIC' ? `Upgrade to ${plan.name}` : 'Manage subscription'}
                </button>
              )}
            </article>
          );
        })}
      </div>
      {current !== 'BASIC' && (
        <button type="button" className="secondary-btn" disabled={busy} onClick={onManage}>Manage Subscription</button>
      )}
      <p>Pro is listed for existing subscribers; self-service checkout supports Pro+ and Venue.</p>
    </div>
  );
}
