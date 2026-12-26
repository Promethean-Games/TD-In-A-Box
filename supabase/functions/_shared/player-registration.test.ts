import { describe, expect, it, vi } from 'vitest';
import { playerRegistrationHandler } from './player-registration.ts';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const values: Record<string, string> = {
  SUPABASE_URL: 'https://waaztkmnfqwogxwntbbk.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'fixture-service',
  APP_ENV: 'staging',
  PLAYER_INVITE_REDIRECT_URL: 'https://players-staging.pages.dev/'
};
const json = (body: unknown) => new Response(JSON.stringify(body));
const request = () => new Request('https://fixture.local', {
  method: 'POST', headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
  body: JSON.stringify({ tournamentId: 'event', playerId: 'player', displayName: 'Example Player', email: 'player@example.invalid' })
});
function fetcher(role = 'TD', granted = false) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/auth/v1/user')) return json({ id: userId });
    if (url.includes('/profiles?select=role,status')) return json([{ role, status: 'ACTIVE' }]);
    if (url.includes('/director_access_grants?')) return json(granted ? [{ user_id: userId }] : []);
    if (url.includes('/profiles?select=id,name,email')) return json([]);
    if (url.includes('/auth/v1/invite?')) return json({ id: userId });
    if (url.endsWith('/tournament_player_accounts')) return json(null);
    throw new Error('Unexpected mocked request');
  });
}
describe('player invitation redirect', () => {
  it('sends the configured staging URL in the Auth redirect query', async () => {
    const fetch = fetcher();
    expect((await playerRegistrationHandler({ get: (name) => values[name] }, fetch)(request())).status).toBe(200);
    const call = fetch.mock.calls.find(([url]) => String(url).includes('/auth/v1/invite?'));
    expect(new URL(String(call?.[0])).searchParams.get('redirect_to')).toBe(values.PLAYER_INVITE_REDIRECT_URL);
  });
  it('fails closed without a staging player destination', async () => {
    const fetch = fetcher();
    const env = { get: (name: string) => name === 'PLAYER_INVITE_REDIRECT_URL' ? undefined : values[name] };
    expect((await playerRegistrationHandler(env, fetch)(request())).status).toBe(503);
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/auth/v1/invite?'))).toBe(false);
  });
  it('allows an explicit director grant but not directory affiliation alone', async () => {
    const env = { get: (name: string) => values[name] };
    expect((await playerRegistrationHandler(env, fetcher('USER', true))(request())).status).toBe(200);
    const denied = fetcher('USER', false);
    expect((await playerRegistrationHandler(env, denied)(request())).status).toBe(403);
    expect(denied.mock.calls.some(([url]) => String(url).includes('/auth/v1/invite?'))).toBe(false);
  });
});
