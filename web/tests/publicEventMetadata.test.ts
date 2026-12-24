import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet } from '../functions/event/[eventId].js';

const html = '<html><head><title>TDTV</title><meta name="description" content="default"></head><body></body></html>';
const event = { id: 'abc-1', title: 'Alice <script> vs. Bob', scheduledStart: '2027-01-01T18:00:00Z',
  eventType: 'STANDALONE_MATCH', gameType: '9-Ball', players: [{ name: 'Alice' }, { name: 'Bob' }],
  payout: 'private payout' };
const context = () => ({
  params: { eventId: 'abc-1' }, request: new Request('https://watchtdtv.com/event/abc-1'),
  env: { SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'public-key',
    ASSETS: { fetch: vi.fn().mockResolvedValue(new Response(html)) } }
});
afterEach(() => vi.unstubAllGlobals());

describe('server-rendered event metadata', () => {
  it('escapes event-specific initial HTML and never includes private data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(event))));
    const response = await onRequestGet(context());
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(body).toContain('Alice &lt;script&gt; vs. Bob | TDTV');
    expect(body).toContain('property="og:description"');
    expect(body).toContain('Alice vs. Bob');
    expect(body).toContain('https://watchtdtv.com/event/abc-1');
    expect(body).not.toContain('private payout');
    expect(body).not.toContain('<script>');
  });
  it('returns no event metadata for private or cancelled events', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('null')));
    const response = await onRequestGet(context());
    expect(response.status).toBe(404);
    const body = await response.text();
    expect(body).toContain('<html>');
    expect(body).not.toContain('Alice');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
  it('rejects malformed IDs without looking up an event and surfaces upstream outages', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('error', { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const invalid = context();
    invalid.params.eventId = '../invalid';
    expect((await onRequestGet(invalid)).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
    expect((await onRequestGet(context())).status).toBe(503);
  });
  it('uses the staging origin and rejects a production project in staging', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(event))));
    const staged = context();
    Object.assign(staged.env, { APP_ENV: 'staging', STAGING_SUPABASE_PROJECT_REF: 'aaaaaaaaaaaaaaaaaaaa',
      PRODUCTION_SUPABASE_PROJECT_REF: 'bbbbbbbbbbbbbbbbbbbb',
      SUPABASE_URL: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_fixture',
      STAGING_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
      EVENT_PUBLIC_ORIGIN: 'https://tdtv-fixture.pages.dev' });
    const response = await onRequestGet(staged);
    expect(await response.text()).toContain('https://tdtv-fixture.pages.dev/event/abc-1');
    staged.env.SUPABASE_URL = 'https://bbbbbbbbbbbbbbbbbbbb.supabase.co';
    expect((await onRequestGet(staged)).status).toBe(503);
  });
});
