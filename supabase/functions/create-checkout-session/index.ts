import { createCheckoutHandler } from '../_shared/checkout-handler.ts';
import { serveHandler } from '../_shared/billing-http.ts';

serveHandler(createCheckoutHandler(Deno.env, fetch));
