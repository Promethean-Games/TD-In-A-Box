import { describe, expect, it, vi } from 'vitest';
import { directorInvitationHandler } from './director-invitation.ts';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const envValues: Record<string, string> = {
  SUPABASE_URL: 'https://krzzosdfqsnanaffrbps.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'fixture-service',
  DIRECTOR_INVITE_REDIRECT_URL: 'https://directors.example.com/'
};
const env = { get: (name: string) => envValues[name] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const request = (body: unknown = { name: 'Director', email: 'td@example.com', username: 'test-td' }) =>
  new Request('https://fixture.local', {
    method: 'POST', headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });

function fakeFetch(admin = true, auditStatus = 200) {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.endsWith('/auth/v1/user')) return json({ id: userId });
    if (url.endsWith('/rpc/is_platform_admin_user')) return json(admin);
    if (url.includes('/auth/v1/invite?')) return json({ id: userId });
    if (url.endsWith('/rpc/admin_record_director_invitation')) return json(null, auditStatus);
    throw new Error(`Unexpected request: ${url}`);
  });
}

describe('director invitation', () => {
  it('requires a verified administrator before using privileged invitation credentials', async () => {
    const fetcher = fakeFetch(false);
    expect((await directorInvitationHandler(env, fetcher)(request())).status).toBe(403);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/auth/v1/invite?'))).toBe(false);
    expect((await directorInvitationHandler(env, fetcher)(new Request('https://fixture.local', { method: 'POST' }))).status).toBe(401);
  });

  it('sends a director invitation that requires the recipient to set a password and records it', async () => {
    const fetcher = fakeFetch();
    const result = await directorInvitationHandler(env, fetcher)(request());
    expect(await result.json()).toEqual({ success: true });
    const invitation = fetcher.mock.calls.find(([url]) => String(url).includes('/auth/v1/invite?'));
    expect(String(invitation?.[0])).toContain(encodeURIComponent(envValues.DIRECTOR_INVITE_REDIRECT_URL));
    expect(JSON.parse(String(invitation?.[1]?.body))).toEqual({
      email: 'td@example.com',
      data: { name: 'Director', username: 'test-td', portal_target: 'directors', force_password_reset: true }
    });
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/rpc/admin_record_director_invitation'))).toBe(true);
  });

  it('rejects invalid input and unsafe redirects without sending an invitation', async () => {
    const fetcher = fakeFetch();
    expect((await directorInvitationHandler(env, fetcher)(request({ name: 'Test', email: 'bad', username: 'x' }))).status).toBe(400);
    const unsafe = { get: (name: string) => name === 'DIRECTOR_INVITE_REDIRECT_URL' ? 'http://example.com' : env.get(name) };
    expect((await directorInvitationHandler(unsafe, fetcher)(request())).status).toBe(503);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/auth/v1/invite?'))).toBe(false);
  });

  it('uses the staging director origin and fails closed if it is missing', async () => {
    const values: Record<string, string> = { ...envValues, APP_ENV: 'staging',
      SUPABASE_URL: 'https://waaztkmnfqwogxwntbbk.supabase.co',
      DIRECTOR_INVITE_REDIRECT_URL: 'https://tdiab-directors-staging.pages.dev/' };
    const staging = { get: (name: string) => values[name] };
    const fetcher = fakeFetch();
    expect((await directorInvitationHandler(staging, fetcher)(request())).status).toBe(200);
    const invitation = fetcher.mock.calls.find(([url]) => String(url).includes('/auth/v1/invite?'));
    expect(new URL(String(invitation?.[0])).searchParams.get('redirect_to')).toBe(values.DIRECTOR_INVITE_REDIRECT_URL);
    delete values.DIRECTOR_INVITE_REDIRECT_URL;
    const missing = fakeFetch();
    expect((await directorInvitationHandler(staging, missing)(request())).status).toBe(503);
    expect(missing.mock.calls.some(([url]) => String(url).includes('/auth/v1/invite?'))).toBe(false);
  });

  it('reports an audit failure without suggesting a second invitation', async () => {
    const result = await directorInvitationHandler(env, fakeFetch(true, 500))(request());
    expect((await result.json()).warning).toContain('do not resend');
  });
});
