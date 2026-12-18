import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import PlanComparison from './PlanComparison';

describe('plan comparison', () => {
  it('shows Basic limits and the available paid checkout choices', () => {
    const markup = renderToStaticMarkup(<PlanComparison current="BASIC" busy={false} pricing={null} pricingError={null}
      onCheckout={vi.fn()} onManage={vi.fn()} />);
    expect(markup).toContain('16 participants per tournament');
    expect(markup).toContain('Upgrade to Pro+');
    expect(markup).toContain('Upgrade to Venue');
    expect(markup).toContain('Current plan');
    expect(markup).not.toContain('$9.99');
  });

  it('does not advertise a Pro+ upgrade to Venue customers', () => {
    const markup = renderToStaticMarkup(<PlanComparison current="VENUE" busy={false} pricing={null} pricingError={null}
      onCheckout={vi.fn()} onManage={vi.fn()} />);
    expect(markup).not.toContain('Upgrade to Pro+');
    expect(markup).not.toContain('Recommended');
    expect(markup).toContain('Manage Subscription');
    expect(markup).toContain('128 participants per tournament');
  });
});
