const encoder = new TextEncoder();

function decodeSignature(value: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(value)) return null;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Verify the Stripe signature over the exact request bytes, not parsed JSON.
 */
export async function verifyStripeSignature(
  body: Uint8Array,
  header: string | null,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300
): Promise<boolean> {
  if (!header || !secret || !Number.isFinite(nowSeconds) || !Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) return false;
  const parts = header.split(',').map((part) => part.trim());
  const timestamps = parts.filter((part) => part.startsWith('t=')).map((part) => part.slice(2));
  if (timestamps.length !== 1 || !/^\d+$/.test(timestamps[0])) return false;
  const timestamp = Number(timestamps[0]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;

  const signatures = parts
    .filter((part) => part.startsWith('v1='))
    .map((part) => decodeSignature(part.slice(3)))
    .filter((value): value is Uint8Array => value !== null);
  if (signatures.length === 0) return false;

  const prefix = encoder.encode(`${timestamps[0]}.`);
  const signedPayload = new Uint8Array(prefix.length + body.length);
  signedPayload.set(prefix);
  signedPayload.set(body, prefix.length);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const results = await Promise.all(signatures.map((signature) => crypto.subtle.verify('HMAC', key, new Uint8Array(signature), signedPayload)));
  return results.some(Boolean);
}
