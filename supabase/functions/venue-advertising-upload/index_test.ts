import { uploadHandler } from './index.ts';

const venue = '11111111-1111-4111-8111-111111111111';
const originalFetch = globalThis.fetch;
function assert(value: boolean, message: string) { if (!value) throw new Error(message); }

Deno.test('upload requires authorization, validates ownership and registers only decoded images', async () => {
  Deno.env.set('SUPABASE_URL', 'https://example.invalid');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-key');
  const png = await Deno.readFile(new URL('../../../web/public/images/par-for-the-course-desktop.png', import.meta.url));
  let allowed = true;
  let stored = 0;
  let registered = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: venue });
    if (url.endsWith('/rpc/can_upload_venue_advertising')) {
      assert(new Headers(init?.headers).get('authorization') === 'Bearer user-token', 'user identity must reach authorization RPC');
      return Response.json(allowed);
    }
    if (url.includes('/storage/v1/object/')) { stored++; return new Response('', { status: 200 }); }
    if (url.endsWith('/venue_advertising_validated_assets')) { registered++; return new Response('', { status: 201 }); }
    throw new Error(`Unexpected request: ${url}`);
  };
  function request(bytes: Uint8Array, authenticated = true) {
    const form = new FormData();
    form.set('venue_id', venue); form.set('purpose', 'TDTV-08'); form.set('variant', 'desktop');
    form.set('file', new File([Uint8Array.from(bytes)], 'creative.png', { type: 'image/png' }));
    return new Request('https://example.invalid', { method: 'POST', headers: authenticated ? { authorization: 'Bearer user-token' } : {}, body: form });
  }
  try {
    assert((await uploadHandler(request(png, false))).status === 401, 'missing auth rejected');
    allowed = false;
    assert((await uploadHandler(request(png))).status === 403, 'other venue rejected');
    allowed = true;
    assert((await uploadHandler(request(new Uint8Array([1, 2, 3])))).status === 400, 'invalid image rejected');
    assert(stored === 0 && registered === 0, 'invalid images must not be stored');
    assert((await uploadHandler(request(png))).status === 200, 'valid image accepted');
    assert(stored === 1 && registered === 1, 'valid image stored and registered');
  } finally {
    globalThis.fetch = originalFetch;
    Deno.env.delete('SUPABASE_URL'); Deno.env.delete('SUPABASE_SERVICE_ROLE_KEY');
  }
});
