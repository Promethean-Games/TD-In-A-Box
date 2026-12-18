import { createPortalHandler } from '../_shared/customer-portal.ts';
import { serveHandler } from '../_shared/billing-http.ts';

serveHandler(createPortalHandler(Deno.env, fetch));
