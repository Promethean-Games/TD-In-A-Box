import { createWebhookHandler } from '../_shared/webhook-handler.ts';
import { serveHandler } from '../_shared/billing-http.ts';

serveHandler(createWebhookHandler(Deno.env, fetch));
