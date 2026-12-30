import webpush from 'npm:web-push@3.6.7';
import { corsHeaders } from '../_shared/billing-http.ts';

type Job = {
  id: number;
  credential_id: string;
  endpoint: string;
  p256dh: string;
  auth_secret: string;
  kind: 'test' | 'assignment';
  table_number: string | null;
  opponent: string | null;
  venue: string | null;
  race: number | null;
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

async function rpc(name: string, args: object, key: string, bearer = key): Promise<unknown> {
  const result = await fetch(`${required('SUPABASE_URL')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    body: JSON.stringify(args)
  });
  if (!result.ok) throw new Error(`Database request failed (${result.status}).`);
  return result.json();
}

function safeEndpoint(endpoint: string): boolean {
  return /^https:\/\/(fcm\.googleapis\.com\/fcm\/send\/|updates\.push\.services\.mozilla\.com\/wpush\/|web\.push\.apple\.com\/)[A-Za-z0-9_~.:/%=-]+$/.test(endpoint)
    && endpoint.length <= 2048;
}

async function dispatch(): Promise<void> {
  const key = required('SUPABASE_SERVICE_ROLE_KEY');
  webpush.setVapidDetails(required('WEB_PUSH_SUBJECT'), required('WEB_PUSH_PUBLIC_KEY'), required('WEB_PUSH_PRIVATE_KEY'));
  for (let count = 0; count < 25; count++) {
    const jobs = await rpc('claim_tournament_push_jobs', {}, key) as Job[];
    const job = jobs[0];
    if (!job) break;
    if (await rpc('tournament_push_job_is_current', { p_id: job.id }, key) !== true) {
      await rpc('finish_tournament_push_job', { p_id: job.id, p_result: 'obsolete' }, key);
      continue;
    }
    let result: 'accepted' | 'expired' | 'retry' | 'failed' = 'failed';
    try {
      if (!safeEndpoint(job.endpoint)) throw new Error('Invalid push endpoint.');
      const body = job.kind === 'test' ? 'Tournament notifications are enabled.' :
        [`Table ${job.table_number}${job.opponent ? ` against ${job.opponent}` : ''}.`,
          job.race ? `Race to ${job.race}${job.venue ? ` at ${job.venue}` : ''}.` : (job.venue ? `At ${job.venue}.` : '')]
          .filter(Boolean).join(' ');
      await webpush.sendNotification(
        { endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth_secret } },
        JSON.stringify({ title: job.kind === 'test' ? 'TDTV — Test notification' : "TDTV — You're Up!", body,
          tag: `tdiab-${job.id}`, credentialId: job.credential_id }),
        { TTL: 120, timeout: 10000, topic: `tdiab-${job.id}` }
      );
      result = 'accepted';
    } catch (error) {
      const status = typeof error === 'object' && error !== null && 'statusCode' in error ? Number(error.statusCode) : 0;
      result = status === 404 || status === 410 ? 'expired' :
        status === 0 || status === 429 || status >= 500 ? 'retry' : 'failed';
    }
    await rpc('finish_tournament_push_job', { p_id: job.id, p_result: result }, key);
  }
}

type AccountJob = {
  id: number;
  endpoint: string;
  p256dh: string;
  auth_secret: string;
  title: string;
  body: string;
  path: string;
};

async function dispatchAccounts(): Promise<void> {
  const key = required('SUPABASE_SERVICE_ROLE_KEY');
  webpush.setVapidDetails(required('WEB_PUSH_SUBJECT'), required('WEB_PUSH_PUBLIC_KEY'), required('WEB_PUSH_PRIVATE_KEY'));
  const deadline = Date.now() + 45_000;
  for (let count = 0; count < 200 && Date.now() < deadline; count++) {
    // Claiming also discards stale jobs, so each claimed job is current.
    const job = (await rpc('claim_participant_push_job', {}, key) as AccountJob[] | null)?.[0];
    if (!job) break;
    let result: 'accepted' | 'expired' | 'retry' | 'failed' = 'failed';
    try {
      if (!safeEndpoint(job.endpoint)) throw new Error('Invalid push endpoint.');
      await webpush.sendNotification(
        { endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth_secret } },
        JSON.stringify({ title: job.title, body: job.body, tag: `tdtv-${job.id}`, path: job.path }),
        { TTL: 120, timeout: 10000 }
      );
      result = 'accepted';
    } catch (error) {
      const status = typeof error === 'object' && error !== null && 'statusCode' in error ? Number(error.statusCode) : 0;
      result = status === 404 || status === 410 ? 'expired' :
        status === 0 || status === 429 || status >= 500 ? 'retry' : 'failed';
    }
    await rpc('finish_participant_push_job', { p_id: job.id, p_result: result }, key);
  }
}

export async function tournamentPushHandler(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  try {
    const body = await request.json() as { action?: string; credential?: string; secret?: string };
    if (body.action === 'test') {
      if (typeof body.credential !== 'string' || !/^[0-9a-f]{64}$/.test(body.credential)) return reply(400, { error: 'Invalid participant link.' });
      await rpc('queue_tournament_push_test', { p_credential: body.credential }, required('SUPABASE_ANON_KEY'));
      return reply(200, { ok: true, queued: true });
    } else if (body.action === 'dispatch') {
      if (!body.secret || body.secret !== required('TOURNAMENT_PUSH_DISPATCH_SECRET')) return reply(401, { error: 'Unauthorized.' });
    } else return reply(400, { error: 'Invalid request.' });
    await dispatch();
    // A database without the account notification migration must not break personal-link delivery.
    await dispatchAccounts().catch(() => console.error('[tournament-push] account dispatch failed'));
    return reply(200, { ok: true });
  } catch {
    console.error('[tournament-push] request failed');
    return reply(503, { error: 'Unable to send notifications. Please try again.' });
  }
}
