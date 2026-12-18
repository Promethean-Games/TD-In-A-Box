import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

test('billing transaction deduplicates events, fences stale snapshots and preserves admin access', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create type public.subscription_tier as enum ('BASIC', 'PRO', 'PRO_PLUS', 'VENUE');
      create type public.user_role as enum ('PLATFORM_ADMIN', 'VENUE_ADMIN', 'TD', 'USER');
      create table auth.users (id uuid primary key, raw_app_meta_data jsonb, updated_at timestamptz);
      create table public.profiles (id uuid primary key, role public.user_role not null,
        tier public.subscription_tier not null, updated_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function public.is_platform_admin_user() returns boolean language sql stable as $$ select false $$;
      grant usage on schema public, auth to anon, authenticated, service_role;
      insert into auth.users values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{"role":"TD"}', now()),
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '{"role":"PLATFORM_ADMIN"}', now()),
        ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '{"role":"TD"}', now());
      insert into public.profiles values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'TD', 'BASIC', now()),
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'PLATFORM_ADMIN', 'BASIC', now()),
        ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'TD', 'BASIC', now());
    `);
    await db.exec(await readFile(new URL('../migrations/20261218030000_stripe_subscriptions.sql', import.meta.url), 'utf8'));
    const verification = await db.exec(await readFile(new URL('../../STRIPE_SUBSCRIPTIONS_VERIFICATION.sql', import.meta.url), 'utf8'));
    const flags = verification[verification.length - 1].rows[0];
    assert.ok(Object.values(flags).every((flag) => flag === true), JSON.stringify(flags));
    await db.exec(`insert into public.stripe_customers(user_id, stripe_customer_id, livemode)
      values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'cus_fixture', false),
             ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'cus_admin', false),
             ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'cus_live', true);`);
    const subscriptions = [{
      id: 'sub_fixture', customer: 'cus_fixture', price_id: 'price_fixture', tier: 'PRO_PLUS', status: 'active',
      current_period_start: 1700000000, current_period_end: 4102444800, cancel_at_period_end: false,
      cancel_at: null, canceled_at: null, livemode: false, entitled: true
    }];
    const user = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const firstAttempt = (await db.query("select * from public.stripe_reserve_checkout($1, 'PRO_PLUS')", [user])).rows[0];
    const secondAttempt = (await db.query("select * from public.stripe_reserve_checkout($1, 'PRO_PLUS')", [user])).rows[0];
    assert.equal(firstAttempt.attempt_id, secondAttempt.attempt_id);
    const changedAttempt = (await db.query("select * from public.stripe_reserve_checkout($1, 'VENUE')", [user])).rows[0];
    assert.equal(changedAttempt.selection_matches, false);
    await db.query("update public.stripe_checkout_attempts set stripe_session_id='cs_test_fixture' where user_id=$1", [user]);
    const replaced = (await db.query("select * from public.stripe_replace_checkout($1,$2,'cs_test_fixture','VENUE')", [user, firstAttempt.attempt_id])).rows[0];
    assert.equal(replaced.tier, 'VENUE');
    assert.notEqual(replaced.attempt_id, firstAttempt.attempt_id);
    assert.equal((await db.query("select * from public.stripe_replace_checkout($1,$2,'cs_test_fixture','PRO_PLUS')", [user, firstAttempt.attempt_id])).rows.length, 0);
    const event = { id: 'evt_fixture', type: 'invoice.paid', created: 1700000000, livemode: false, customer: 'cus_fixture' };
    const reserve = async (customer) => (await db.query('select * from public.stripe_reserve_sync($1,false)', [customer])).rows[0].generation;
    const apply = (id, customer, generation, list, evt, mode = false) => db.query(
      'select public.stripe_apply_sync($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7) as result',
      [id, customer, generation, mode, JSON.stringify(list), evt ? JSON.stringify(evt) : null, 'test']);
    const old = await reserve('cus_fixture');
    const generation = await reserve('cus_fixture');
    await assert.rejects(apply(user, 'cus_fixture', old, subscriptions, event), /Stale/);
    assert.equal((await db.query("select * from public.stripe_reserve_sync('cus_fixture',true)")).rows.length, 0);
    for (const bad of [
      { ...subscriptions[0], livemode: null },
      Object.fromEntries(Object.entries(subscriptions[0]).filter(([key]) => key !== 'livemode')),
      { ...subscriptions[0], livemode: true },
      { ...subscriptions[0], livemode: 'false' },
      { ...subscriptions[0], customer: 'cus_admin' }
    ]) await assert.rejects(apply(user, 'cus_fixture', generation, [bad], event), /Invalid subscription/);
    for (const badEvent of [
      { ...event, livemode: true }, { ...event, livemode: null },
      Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'livemode')),
      { ...event, customer: 'cus_admin' }
    ]) await assert.rejects(apply(user, 'cus_fixture', generation, subscriptions, badEvent), /Invalid webhook/);
    await assert.rejects(apply(user, 'cus_fixture', generation, subscriptions, event, true), /mode mismatch/);
    await assert.rejects(apply(user, 'cus_fixture', generation, subscriptions, event, null), /mode mismatch/);
    await assert.rejects(apply(user, 'cus_admin', generation, subscriptions, event), /Stale or invalid/);
    const liveGeneration = (await db.query("select * from public.stripe_reserve_sync('cus_live',true)")).rows[0].generation;
    await assert.rejects(apply('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'cus_live', liveGeneration,
      [{ ...subscriptions[0], customer: 'cus_live' }], null, true), /Invalid subscription/);
    await assert.rejects(apply('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'cus_live', liveGeneration,
      [], null, false), /mode mismatch/);
    assert.equal((await db.query('select count(*)::int as count from public.stripe_subscriptions')).rows[0].count, 0);
    assert.equal((await db.query('select count(*)::int as count from public.stripe_webhook_events')).rows[0].count, 0);
    assert.equal((await db.query('select count(*)::int as count from public.stripe_subscription_sync_history')).rows[0].count, 0);
    assert.equal((await db.query('select tier from public.profiles where id=$1', [user])).rows[0].tier, 'BASIC');
    await assert.rejects(apply(user, 'cus_fixture', generation,
      [...subscriptions, { ...subscriptions[0], id: 'sub_duplicate' }], event), /Multiple entitled/);
    assert.equal((await db.query('select count(*)::int as count from public.stripe_webhook_events')).rows[0].count, 0);
    assert.equal((await apply(user, 'cus_fixture', generation, subscriptions, event)).rows[0].result, 'applied');
    assert.equal((await db.query('select tier, role from public.profiles where id=$1', [user])).rows[0].tier, 'PRO_PLUS');
    const duplicateGeneration = await reserve('cus_fixture');
    assert.equal((await apply(user, 'cus_fixture', duplicateGeneration, [], event)).rows[0].result, 'duplicate');
    assert.equal((await db.query('select tier from public.profiles where id=$1', [user])).rows[0].tier, 'PRO_PLUS');
    const upgrade = await reserve('cus_fixture');
    await apply(user, 'cus_fixture', upgrade, [{ ...subscriptions[0], price_id: 'price_venue', tier: 'VENUE' }],
      { ...event, id: 'evt_upgrade', type: 'customer.subscription.updated', created: 1700000001 });
    assert.equal((await db.query('select tier from public.profiles where id=$1', [user])).rows[0].tier, 'VENUE');
    const failed = await reserve('cus_fixture');
    await apply(user, 'cus_fixture', failed, [{ ...subscriptions[0], status: 'past_due', entitled: false }],
      { ...event, id: 'evt_failure', type: 'invoice.payment_failed', created: 1700000002 });
    assert.equal((await db.query('select tier from public.profiles where id=$1', [user])).rows[0].tier, 'BASIC');
    assert.notEqual((await db.query('select last_payment_failure_at from public.stripe_subscriptions where user_id=$1', [user])).rows[0].last_payment_failure_at, null);
    const recovered = await reserve('cus_fixture');
    await apply(user, 'cus_fixture', recovered, subscriptions,
      { ...event, id: 'evt_recovery', type: 'invoice.paid', created: 1700000003 });
    assert.equal((await db.query('select tier from public.profiles where id=$1', [user])).rows[0].tier, 'PRO_PLUS');
    const cancellation = await reserve('cus_fixture');
    await apply(user, 'cus_fixture', cancellation, [{ ...subscriptions[0], status: 'canceled', entitled: false }],
      { ...event, id: 'evt_cancel', type: 'customer.subscription.deleted', created: 1700000001 });
    assert.equal((await db.query('select tier from public.profiles where id=$1', [user])).rows[0].tier, 'BASIC');
    await db.query("update public.profiles set tier='PRO' where id=$1", [user]);
    const manual = await reserve('cus_fixture');
    await apply(user, 'cus_fixture', manual, [{ ...subscriptions[0], status: 'canceled', entitled: false }], null);
    assert.equal((await db.query('select tier from public.profiles where id=$1', [user])).rows[0].tier, 'PRO');
    const adminGeneration = await reserve('cus_admin');
    await apply('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'cus_admin', adminGeneration,
      [{ ...subscriptions[0], id: 'sub_admin', customer: 'cus_admin', tier: 'VENUE' }], null);
    assert.deepEqual((await db.query("select role, tier from public.profiles where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'")).rows[0],
      { role: 'PLATFORM_ADMIN', tier: 'BASIC' });
    assert.equal((await db.query("select has_function_privilege('authenticated', 'public.stripe_reserve_sync(text,boolean)', 'EXECUTE') as allowed")).rows[0].allowed, false);
    assert.equal((await db.query("select has_sequence_privilege('authenticated', 'public.stripe_subscription_sync_history_id_seq', 'USAGE') as allowed")).rows[0].allowed, false);
    await db.exec(`set role authenticated; set request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'`);
    const visible = await db.query('select user_id from public.stripe_subscriptions');
    assert.deepEqual(visible.rows.map((row) => row.user_id), [user]);
    assert.equal((await db.query("select row_security_active('public.stripe_subscriptions') as active")).rows[0].active, true);
    assert.equal((await db.query("select count(*)::int as count from public.stripe_subscriptions where user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'")).rows[0].count, 0);
    await assert.rejects(db.exec("select * from public.stripe_customers"), /permission denied/);
    await assert.rejects(db.exec("update public.stripe_subscriptions set tier='VENUE'"), /permission denied/);
    await assert.rejects(db.exec("select * from public.stripe_reserve_sync('cus_admin',false)"), /permission denied/);
    await db.exec("set request.jwt.claim.sub = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'");
    assert.deepEqual((await db.query('select user_id from public.stripe_subscriptions')).rows.map((row) => row.user_id),
      ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']);
    await db.exec('reset role');
  } finally {
    await db.close();
  }
});
