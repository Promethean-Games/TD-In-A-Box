import { describe, expect, it, vi } from 'vitest';
import { onRequest } from '../functions/_middleware.js';

describe('Venue Pages hostname redirect', () => {
  it('permanently redirects the Pages hostname and preserves path and query', async () => {
    const response = await onRequest({
      request: new Request('https://tdiab-venue.pages.dev/venue/events?status=active'),
      next: vi.fn()
    });

    expect(response.status).toBe(301);
    expect(response.headers.get('Location')).toBe('https://venue.watchtdtv.com/venue/events?status=active');
  });

  it('serves the custom domain without redirecting it', async () => {
    const next = vi.fn().mockResolvedValue(new Response('venue portal'));
    const response = await onRequest({
      request: new Request('https://venue.watchtdtv.com/venue/events'),
      next
    });

    expect(response.status).toBe(200);
    expect(next).toHaveBeenCalledOnce();
  });
});
