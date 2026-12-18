import { createHmac, webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { verifyStripeSignature } from '../../../supabase/functions/_shared/stripe-signature';

vi.stubGlobal('crypto', webcrypto);

const secret = 'whsec_fixture_only';
const timestamp = 1700000000;
const body = new TextEncoder().encode('{"id":"evt_test","type":"invoice.paid"}');
const signature = createHmac('sha256', secret)
  .update(`${timestamp}.`)
  .update(body)
  .digest('hex');

describe('Stripe signature verification', () => {
  it('accepts a valid signature and multiple rotated signatures', async () => {
    expect(await verifyStripeSignature(body, `t=${timestamp},v1=${'0'.repeat(64)},v1=${signature}`, secret, timestamp)).toBe(true);
  });

  it('rejects missing, modified, expired and malformed signatures', async () => {
    expect(await verifyStripeSignature(body, null, secret, timestamp)).toBe(false);
    expect(await verifyStripeSignature(new TextEncoder().encode('{}'), `t=${timestamp},v1=${signature}`, secret, timestamp)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${timestamp},v1=${signature}`, secret, timestamp + 301)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${timestamp},t=${timestamp},v1=${signature}`, secret, timestamp)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${timestamp},v1=invalid`, secret, timestamp)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${timestamp},v1=${signature}`, '', timestamp)).toBe(false);
  });
});
