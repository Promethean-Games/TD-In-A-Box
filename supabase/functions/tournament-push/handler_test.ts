import webpush from 'npm:web-push@3.6.7';
import { createECDH, randomBytes } from 'node:crypto';
import { tournamentPushHandler } from './handler.ts';

Deno.test('dispatch rejects unauthorized calls and sends a claimed, current assignment', async () => {
  const savedFetch = globalThis.fetch;
  const oldSend = webpush.sendNotification;
  const oldVapid = webpush.setVapidDetails;
  const names = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'WEB_PUSH_SUBJECT', 'WEB_PUSH_PUBLIC_KEY',
    'WEB_PUSH_PRIVATE_KEY', 'TOURNAMENT_PUSH_DISPATCH_SECRET'];
  const previous = new Map(names.map((name) => [name, Deno.env.get(name)]));
  const calls: string[] = [];
  let claims = 0;
  let current = true;
  let sends = 0;
  try {
    for (const name of names) Deno.env.set(name, name === 'SUPABASE_URL' ? 'https://db.example.test' : 'test-value');
    globalThis.fetch = (async (input: string | URL | Request) => {
      const path = String(input).split('/').pop() ?? '';
      calls.push(path);
      if (path === 'claim_tournament_push_jobs') {
        return Response.json(claims++ === 0 ? [{
          id: 1, credential_id: 'a'.repeat(64), endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'key', auth_secret: 'auth',
          kind: 'assignment', table_number: '4', opponent: 'Bob', venue: 'Test hall', race: 3
        }] : []);
      }
      if (path === 'tournament_push_job_is_current') return Response.json(current);
      return Response.json(null);
    }) as typeof fetch;
    webpush.setVapidDetails = () => {};
    let payload = '';
    webpush.sendNotification = (_subscription: unknown, data: unknown) => {
      sends++;
      payload = String(data);
      return Promise.resolve({ statusCode: 201, body: '', headers: {} });
    };
    const request = (secret: string) => new Request('https://function.example.test', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'dispatch', secret })
    });

    const unauthorized = await tournamentPushHandler(request('wrong'));
    if (unauthorized.status !== 401 || calls.length !== 0) throw new Error('Unauthorized dispatch was accepted.');
    const response = await tournamentPushHandler(request('test-value'));
    if (response.status !== 200 || !payload.includes('Table 4 against Bob.') || !payload.includes('Race to 3 at Test hall.') ||
        JSON.parse(payload).credentialId !== 'a'.repeat(64)) {
      throw new Error('Assignment payload was not dispatched.');
    }
    if (!calls.includes('tournament_push_job_is_current') || !calls.includes('finish_tournament_push_job')) {
      throw new Error('Dispatch did not revalidate and finish the job.');
    }
    claims = 0;
    current = false;
    const obsolete = await tournamentPushHandler(request('test-value'));
    if (obsolete.status !== 200 || sends !== 1) throw new Error('Obsolete assignment was sent.');
  } finally {
    globalThis.fetch = savedFetch;
    webpush.sendNotification = oldSend;
    webpush.setVapidDetails = oldVapid;
    for (const [name, value] of previous) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

Deno.test('web-push creates encrypted VAPID requests in the Edge runtime', () => {
  const keys = webpush.generateVAPIDKeys();
  const browser = createECDH('prime256v1');
  browser.generateKeys();
  const details = webpush.generateRequestDetails({
    endpoint: 'https://fcm.googleapis.com/fcm/send/example',
    keys: { p256dh: browser.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') }
  }, 'test', { vapidDetails: { subject: 'mailto:push@example.test', publicKey: keys.publicKey, privateKey: keys.privateKey } });
  if (!details.headers.Authorization || !details.headers['Content-Encoding'] || !details.body?.length) {
    throw new Error('VAPID request generation failed.');
  }
});

Deno.test('participant test requests do not dispatch other players jobs', async () => {
  const savedFetch = globalThis.fetch;
  const names = ['SUPABASE_URL', 'SUPABASE_ANON_KEY'];
  const previous = new Map(names.map((name) => [name, Deno.env.get(name)]));
  const calls: string[] = [];
  try {
    Deno.env.set('SUPABASE_URL', 'https://db.example.test');
    Deno.env.set('SUPABASE_ANON_KEY', 'test-key');
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls.push(String(input).split('/').pop() ?? '');
      return Response.json(null);
    }) as typeof fetch;
    const response = await tournamentPushHandler(new Request('https://function.example.test', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'test', credential: 'a'.repeat(64) })
    }));
    if (response.status !== 200 || calls.length !== 1 || calls[0] !== 'queue_tournament_push_test') {
      throw new Error('Test request dispatched unrelated jobs.');
    }
  } finally {
    globalThis.fetch = savedFetch;
    for (const [name, value] of previous) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

Deno.test('account notifications are dispatched with their public tournament path and expiry recorded', async () => {
  const savedFetch = globalThis.fetch;
  const oldSend = webpush.sendNotification;
  const oldVapid = webpush.setVapidDetails;
  const names = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'WEB_PUSH_SUBJECT', 'WEB_PUSH_PUBLIC_KEY',
    'WEB_PUSH_PRIVATE_KEY', 'TOURNAMENT_PUSH_DISPATCH_SECRET'];
  const previous = new Map(names.map((name) => [name, Deno.env.get(name)]));
  let claims = 0;
  const results: string[] = [];
  const payloads: string[] = [];
  try {
    for (const name of names) Deno.env.set(name, name === 'SUPABASE_URL' ? 'https://db.example.test' : 'test-value');
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const path = String(input).split('/').pop() ?? '';
      if (path === 'claim_participant_push_job') {
        return Response.json(claims < 2 ? [{ id: ++claims, endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
          p256dh: 'key', auth_secret: 'auth', title: 'TDTV', body: 'Table 4.', path: '/join/ABCD1234' }] : []);
      }
      if (path === 'finish_participant_push_job') results.push(JSON.parse(String(init?.body)).p_result);
      return Response.json(path === 'claim_tournament_push_jobs' ? [] : null);
    }) as typeof fetch;
    webpush.setVapidDetails = () => {};
    webpush.sendNotification = (_subscription: unknown, data: unknown) => {
      payloads.push(String(data));
      return payloads.length === 1 ? Promise.resolve({ statusCode: 201, body: '', headers: {} })
        : Promise.reject(Object.assign(new Error('gone'), { statusCode: 410 }));
    };
    const response = await tournamentPushHandler(new Request('https://function.example.test', {
      method: 'POST', body: JSON.stringify({ action: 'dispatch', secret: 'test-value' })
    }));
    if (response.status !== 200 || JSON.parse(payloads[0]).path !== '/join/ABCD1234' ||
        results.join() !== 'accepted,expired') {
      throw new Error('Account notifications were not dispatched correctly.');
    }
  } finally {
    globalThis.fetch = savedFetch;
    webpush.sendNotification = oldSend;
    webpush.setVapidDetails = oldVapid;
    for (const [name, value] of previous) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
