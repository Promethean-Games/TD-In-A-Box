import { createReconcileHandler } from '../_shared/reconcile-handler.ts';
import { serveHandler } from '../_shared/billing-http.ts';

serveHandler(createReconcileHandler(Deno.env, fetch));
