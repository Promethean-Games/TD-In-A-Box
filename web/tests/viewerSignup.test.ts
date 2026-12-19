import { describe, expect, it, vi } from 'vitest';
import { viewerSignupHandler } from '../../supabase/functions/_shared/viewer-signup';

const env = { get: (name: string) => name === 'SUPABASE_URL' ? 'https://example.invalid' : name === 'SUPABASE_SERVICE_ROLE_KEY' ? 'service-key' : undefined };
const details = {
  firstName: ' Alice ', lastName: ' Private ', location: ' Austin ',
  email: 'ALICE@example.invalid', password: 'a-password'
};

function request(body: unknown = details) {
  return new Request('https://example.invalid/viewer-signup', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
}

describe('viewer registration endpoint', () => {
  it('creates only a viewer account without requiring confirmation', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json(true))
      .mockResolvedValueOnce(Response.json({ id: 'viewer-id' }));
    const result = await viewerSignupHandler(env, fetcher)(request({ ...details, role: 'PLATFORM_ADMIN', portal_target: 'directors' }));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ success: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const payload = JSON.parse(fetcher.mock.calls[1][1].body);
    expect(payload).toEqual({
      email: 'alice@example.invalid', password: 'a-password', email_confirm: true,
      user_metadata: {
        portal_target: 'viewer', name: 'Alice', first_name: 'Alice', last_name: 'Private', location: 'Austin'
      }
    });
  });

  it('rejects invalid details before calling the service', async () => {
    const fetcher = vi.fn();
    const result = await viewerSignupHandler(env, fetcher)(request({ ...details, lastName: ' ' }));
    expect(result.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects oversized requests even without a content-length header', async () => {
    const fetcher = vi.fn();
    const result = await viewerSignupHandler(env, fetcher)(request({ ...details, lastName: 'x'.repeat(5000) }));
    expect(result.status).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('enforces the registration limit before creating accounts', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(false));
    const result = await viewerSignupHandler(env, fetcher)(request());
    expect(result.status).toBe(429);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('surfaces failures without returning upstream secrets', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(true))
      .mockResolvedValueOnce(new Response('secret details', { status: 422 }));
    const result = await viewerSignupHandler(env, fetcher)(request());
    expect(result.status).toBe(400);
    expect(JSON.stringify(await result.json())).not.toContain('secret details');
  });
});
