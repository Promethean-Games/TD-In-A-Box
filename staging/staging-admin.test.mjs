import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stagingAdminConfig } from './staging-admin.mjs';

const env = {
  STAGING_SUPABASE_PROJECT_REF: 'aaaaaaaaaaaaaaaaaaaa',
  PRODUCTION_SUPABASE_PROJECT_REF: 'bbbbbbbbbbbbbbbbbbbb',
  PGPASSWORD: 'fixture-only',
  PGSSLROOTCERT: 'fixture-ca.pem',
  STAGING_ADMIN_USER_ID: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
};

test('staging provisioning requires a distinct explicit project and authenticated user UUID', () => {
  assert.equal(stagingAdminConfig(env, 'provision').staging, env.STAGING_SUPABASE_PROJECT_REF);
  assert.throws(() => stagingAdminConfig({ ...env, STAGING_SUPABASE_PROJECT_REF: env.PRODUCTION_SUPABASE_PROJECT_REF }, 'provision'), /Distinct/);
  assert.throws(() => stagingAdminConfig({ ...env, PRODUCTION_SUPABASE_PROJECT_REF: '' }, 'mark'), /Distinct/);
  assert.throws(() => stagingAdminConfig({ ...env, STAGING_ADMIN_USER_ID: "';drop table profiles;--" }, 'provision'), /UUID/);
  assert.throws(() => stagingAdminConfig({ ...env, PGSSLROOTCERT: '' }, 'provision'), /PGSSLROOTCERT/);
  assert.throws(() => stagingAdminConfig(env, 'unexpected'), /Specify/);
});
