import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateStaging } from '../web/scripts/staging-config.mjs';

const env = {
  STAGING_SUPABASE_PROJECT_REF: 'aaaaaaaaaaaaaaaaaaaa',
  PRODUCTION_SUPABASE_PROJECT_REF: 'bbbbbbbbbbbbbbbbbbbb',
  STAGING_SUPABASE_URL: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co',
  STAGING_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
  STAGING_TDTV_ORIGIN: 'https://tdtv-fixture.pages.dev',
  STAGING_DIRECTOR_ORIGIN: 'https://directors-fixture.pages.dev',
  STAGING_ADMIN_ORIGIN: 'https://admin-fixture.pages.dev'
};
test('requires a separate explicitly configured staging project and origins', () => {
  assert.equal(validateStaging(env).url, env.STAGING_SUPABASE_URL);
  assert.throws(() => validateStaging({ ...env, STAGING_SUPABASE_URL: '' }), /Missing/);
  assert.throws(() => validateStaging({ ...env, PRODUCTION_SUPABASE_PROJECT_REF: env.STAGING_SUPABASE_PROJECT_REF }), /distinct/);
  assert.throws(() => validateStaging({ ...env, STAGING_SUPABASE_URL: 'https://bbbbbbbbbbbbbbbbbbbb.supabase.co' }), /exact/);
  assert.throws(() => validateStaging({ ...env, STAGING_SUPABASE_ANON_KEY: 'sb_secret_no' }), /public/);
  assert.throws(() => validateStaging({ ...env, STAGING_TDTV_ORIGIN: 'https://watchtdtv.com' }), /production/);
  assert.throws(() => validateStaging({ ...env, STAGING_TDTV_ORIGIN: env.STAGING_ADMIN_ORIGIN }), /distinct/);
});
