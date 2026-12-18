import { createPricingHandler } from '../_shared/pricing.ts';
import { serveHandler } from '../_shared/billing-http.ts';

serveHandler(createPricingHandler(Deno.env, fetch));
