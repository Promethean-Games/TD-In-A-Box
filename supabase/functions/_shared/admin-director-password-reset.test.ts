import { describe, expect, it, vi } from 'vitest';
import { adminDirectorPasswordResetHandler } from './admin-director-password-reset.ts';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const envValues: Record<string, string> = {
  SUPABASE_URL: 'https://krzzosdfqsnanaffrbps.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'fixture-service',
  DIRECTOR_PASSWORD_RESET_REDIRECT_URL: 'https://directors.example.com/password-reset'
};
const env = { get: (name: string) => envValues[name] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const request = (body: unknown = { userId }) => new Request('https://fixture.local', {
  method: 'POST', headers: { authorization: 'Bearer fixture-admin-token', 'content-type': 'application/json' },
  body: JSON.stringify(body)
});

function fakeFetch(authorized = true, directorExists = true) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.endsWith('/auth/v1/user')) return json({ id: userId });
    if (url.endsWith('/rpc/admin_director_tier_details')) {
      return authorized ? json(directorExists ? [{ user_id: userId }] : []) : json({}, 400);
    }
    if (url.endsWith(`/auth/v1/admin/users/${userId}`)) return json({ id: userId, email: 'td@example.com' });
    if (url.includes('/auth/v1/recover?')) return json({});
    throw new Error(`Unexpected request: ${url} ${init?.method ?? ''}`);
  });
}

describe('admin director password reset', () => {
  it('sends a reset email to the authenticated email of a verified director', async () => {
    const fetcher = fakeFetch();
    const result = await adminDirectorPasswordResetHandler(env, fetcher)(request());
    expect(await result.json()).toEqual({ success: true, email: 'td@example.com' });

    const reset = fetcher.mock.calls.find(([url]) => String(url).includes('/auth/v1/recover?'));
    expect(String(reset?.[0])).toContain(encodeURIComponent(envValues.DIRECTOR_PASSWORD_RESET_REDIRECT_URL));
    expect(JSON.parse(String(reset?.[1]?.body))).toEqual({ email: 'td@example.com' });
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith(`/auth/v1/admin/users/${userId}`))).toBe(true);
  });

  it('requires trusted admin access before looking up or sending to an account', async () => {
    const fetcher = fakeFetch(false);
    expect((await adminDirectorPasswordResetHandler(env, fetcher)(request())).status).toBe(403);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/auth/v1/admin/users/'))).toBe(false);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/auth/v1/recover?'))).toBe(false);
  });

  it('rejects non-director accounts and malformed ids without sending email', async () => {
    const fetcher = fakeFetch(true, false);
    expect((await adminDirectorPasswordResetHandler(env, fetcher)(request())).status).toBe(404);
    expect((await adminDirectorPasswordResetHandler(env, fetcher)(request({ userId: 'invalid' }))).status).toBe(400);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/auth/v1/recover?'))).toBe(false);
  });

  it('rejects unsafe reset redirects before sending email', async () => {
    const unsafe = { get: (name: string) => name === 'DIRECTOR_PASSWORD_RESET_REDIRECT_URL' ? 'http://example.com' : env.get(name) };
    const fetcher = fakeFetch();
    expect((await adminDirectorPasswordResetHandler(unsafe, fetcher)(request())).status).toBe(503);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/auth/v1/recover?'))).toBe(false);
  });

  it('uses the configured staging reset URL and requires it', async () => {
    const values: Record<string, string> = { ...envValues, APP_ENV: 'staging',
      SUPABASE_URL: 'https://waaztkmnfqwogxwntbbk.supabase.co',
      DIRECTOR_PASSWORD_RESET_REDIRECT_URL: 'https://tdiab-directors-staging.pages.dev/password-reset' };
    const staging = { get: (name: string) => values[name] };
    const fetcher = fakeFetch();
    expect((await adminDirectorPasswordResetHandler(staging, fetcher)(request())).status).toBe(200);
    const reset = fetcher.mock.calls.find(([url]) => String(url).includes('/auth/v1/recover?'));
    expect(new URL(String(reset?.[0])).searchParams.get('redirect_to')).toBe(values.DIRECTOR_PASSWORD_RESET_REDIRECT_URL);
    delete values.DIRECTOR_PASSWORD_RESET_REDIRECT_URL;
    const missing = fakeFetch();
    expect((await adminDirectorPasswordResetHandler(staging, missing)(request())).status).toBe(503);
    expect(missing.mock.calls.some(([url]) => String(url).includes('/auth/v1/recover?'))).toBe(false);
  });
});
