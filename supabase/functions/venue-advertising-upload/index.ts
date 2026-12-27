import { validateImage, type Purpose, type Variant } from './image.ts';
import { authenticatedUser, corsHeaders, HttpError, methodCheck, required, response } from '../_shared/billing-http.ts';

const purposes: Purpose[] = ['LOGO', 'TDTV-03', 'TDTV-05', 'TDTV-06', 'TDTV-08'];
const variants: Variant[] = ['logo', 'desktop', 'mobile'];
const maxRequest = 2097152 + 65536;

async function boundedBody(request: Request): Promise<Uint8Array> {
  if (!request.body) throw new HttpError(400, 'An image is required.');
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxRequest) { await reader.cancel(); throw new HttpError(413, 'Image request is too large.'); }
    parts.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { body.set(part, offset); offset += part.length; }
  return body;
}

export async function uploadHandler(request: Request): Promise<Response> {
  const invalidMethod = methodCheck(request);
  if (invalidMethod) return invalidMethod;
  try {
    await authenticatedUser(Deno.env, fetch, request);
    const url = required(Deno.env, 'SUPABASE_URL');
    const key = required(Deno.env, 'SUPABASE_SERVICE_ROLE_KEY');
    const auth = request.headers.get('authorization')!;
    const body = await boundedBody(request);
    let form: FormData;
    try {
      form = await new Request('http://localhost', {
        method: 'POST', headers: { 'content-type': request.headers.get('content-type') ?? '' }, body: Uint8Array.from(body)
      }).formData();
    } catch {
      throw new HttpError(400, 'Invalid multipart image upload.');
    }
    const venue = form.get('venue_id');
    const purpose = form.get('purpose');
    const variant = form.get('variant');
    const file = form.get('file');
    if (typeof venue !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(venue)
      || typeof purpose !== 'string' || !purposes.includes(purpose as Purpose)
      || typeof variant !== 'string' || !variants.includes(variant as Variant)
      || !(file instanceof File)) throw new HttpError(400, 'Invalid image upload request.');
    const check = await fetch(`${url}/rest/v1/rpc/can_upload_venue_advertising`, {
      method: 'POST', headers: { apikey: key, authorization: auth, 'content-type': 'application/json' },
      body: JSON.stringify({ p_venue: venue })
    });
    if (!check.ok) throw new HttpError(502, 'Unable to verify venue access.');
    if (await check.json() !== true) throw new HttpError(403, 'Venue advertising access denied.');
    let image: ReturnType<typeof validateImage>;
    try { image = validateImage(new Uint8Array(await file.arrayBuffer()), purpose as Purpose, variant as Variant); }
    catch (error) {
      console.error('[venue-advertising-upload] image rejected', error instanceof Error ? error.message : 'decode failed');
      throw new HttpError(400, 'The image is invalid, unsupported, or has incorrect dimensions.');
    }
    const path = `${venue}/${crypto.randomUUID()}.png`;
    const headers = { apikey: key, authorization: `Bearer ${key}` };
    const upload = await fetch(`${url}/storage/v1/object/venue-advertising-validated/${path}`, {
      method: 'POST', headers: { ...headers, 'content-type': 'image/png', 'x-upsert': 'false' }, body: image.data
    });
    if (!upload.ok) throw new HttpError(502, 'Unable to store the validated image.');
    const register = await fetch(`${url}/rest/v1/venue_advertising_validated_assets`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ path, venue_id: venue, purpose, variant, width: image.width, height: image.height })
    });
    if (!register.ok) {
      const cleanup = await fetch(`${url}/storage/v1/object/venue-advertising-validated/${path}`, {
        method: 'DELETE', headers
      });
      if (!cleanup.ok) console.error('[venue-advertising-upload] failed to remove unregistered image', path);
      throw new HttpError(502, 'Unable to register the validated image.');
    }
    return response(200, { path });
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message });
    console.error('[venue-advertising-upload] request failed', error instanceof Error ? error.message : 'unknown error');
    return new Response(JSON.stringify({ error: 'Unable to process the image.' }), { status: 500, headers: corsHeaders });
  }
}

if (import.meta.main) Deno.serve(uploadHandler);
