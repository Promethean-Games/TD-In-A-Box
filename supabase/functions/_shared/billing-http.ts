export type Environment = { get(name: string): string | undefined };
export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json'
};

export function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

export function required(env: Environment, name: string): string {
  const value = env.get(name)?.trim();
  if (!value) throw new HttpError(503, `Billing configuration is missing ${name}.`);
  return value;
}

export function stripeLivemode(env: Environment): boolean {
  const key = required(env, 'STRIPE_SECRET_KEY');
  if (/^(rk|sk)_live_/.test(key)) return true;
  if (/^(rk|sk)_test_/.test(key)) return false;
  throw new HttpError(503, 'Invalid Stripe API key configuration.');
}

export async function jsonRequest<T>(fetcher: Fetch, url: string, init: RequestInit): Promise<T> {
  const result = await fetcher(url, init);
  if (!result.ok) {
    console.error('[billing] upstream request failed', { status: result.status, host: new URL(url).host });
    throw new HttpError(502, 'Billing service request failed.');
  }
  try {
    return await result.json() as T;
  } catch {
    throw new HttpError(502, 'Billing service returned an invalid response.');
  }
}

export async function authenticatedUser(env: Environment, fetcher: Fetch, request: Request): Promise<{ id: string; email?: string }> {
  const authorization = request.headers.get('authorization');
  if (!authorization || !/^Bearer\s+\S+$/i.test(authorization)) throw new HttpError(401, 'Authentication required.');
  const url = required(env, 'SUPABASE_URL');
  const response = await fetcher(`${url}/auth/v1/user`, {
    headers: { apikey: required(env, 'SUPABASE_SERVICE_ROLE_KEY'), authorization }
  });
  if (response.status === 401 || response.status === 403) throw new HttpError(401, 'Authentication required.');
  if (!response.ok) throw new HttpError(502, 'Unable to verify authentication.');
  const user = await response.json() as { id?: unknown; email?: unknown };
  if (typeof user.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id)) {
    throw new HttpError(401, 'Authentication required.');
  }
  return { id: user.id, email: typeof user.email === 'string' ? user.email : undefined };
}

export async function database<T>(env: Environment, fetcher: Fetch, path: string, init: RequestInit = {}): Promise<T> {
  const key = required(env, 'SUPABASE_SERVICE_ROLE_KEY');
  return jsonRequest<T>(fetcher, `${required(env, 'SUPABASE_URL')}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', ...init.headers }
  });
}

export async function stripe<T>(
  env: Environment,
  fetcher: Fetch,
  path: string,
  params?: URLSearchParams,
  idempotencyKey?: string
): Promise<T> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${required(env, 'STRIPE_SECRET_KEY')}`,
    'stripe-version': '2024-06-20'
  };
  if (params) headers['content-type'] = 'application/x-www-form-urlencoded';
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  return jsonRequest<T>(fetcher, `https://api.stripe.com/v1/${path}`, {
    method: params ? 'POST' : 'GET',
    headers,
    body: params?.toString()
  });
}

export function serveHandler(handler: (request: Request) => Promise<Response>): void {
  Deno.serve(handler);
}

export function handleError(error: unknown): Response {
  if (error instanceof HttpError) return response(error.status, { error: error.message });
  console.error('[billing] unexpected error', error instanceof Error ? error.message : 'unknown error');
  return response(500, { error: 'Billing request failed.' });
}

export function methodCheck(request: Request): Response | null {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return response(405, { error: 'Method not allowed.' });
  return null;
}
