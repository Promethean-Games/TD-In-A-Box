import { describe, expect, it } from 'vitest';
import { redirectUrl } from './redirects.ts';

const production = 'https://krzzosdfqsnanaffrbps.supabase.co';
const staging = 'https://waaztkmnfqwogxwntbbk.supabase.co';
const makeEnv = (values: Record<string, string>) => ({ get: (name: string) => values[name] });

describe('environment-specific redirects', () => {
  it('preserves legacy production defaults only for the production project', () => {
    expect(redirectUrl(makeEnv({ SUPABASE_URL: production }), 'TARGET', 'https://app.watchtdtv.com/account'))
      .toBe('https://app.watchtdtv.com/account');
    expect(() => redirectUrl(makeEnv({ SUPABASE_URL: staging }), 'TARGET', 'https://app.watchtdtv.com/account'))
      .toThrow('environment');
  });
  it('requires explicit non-production URLs and rejects production hosts', () => {
    const values = { SUPABASE_URL: staging, APP_ENV: 'staging' };
    expect(() => redirectUrl(makeEnv(values), 'TARGET', 'https://app.watchtdtv.com')).toThrow('not configured');
    expect(() => redirectUrl(makeEnv({ ...values, TARGET: 'https://app.watchtdtv.com/' }), 'TARGET')).toThrow('Invalid');
    expect(() => redirectUrl(makeEnv({ ...values, TARGET: 'http://example.test/' }), 'TARGET')).toThrow('Invalid');
    expect(redirectUrl(makeEnv({ ...values, TARGET: 'https://tdiab-directors-staging.pages.dev/account' }), 'TARGET'))
      .toBe('https://tdiab-directors-staging.pages.dev/account');
    expect(() => redirectUrl(makeEnv({ ...values, APP_ENV: 'production' }), 'TARGET')).toThrow('production Supabase');
  });
});
