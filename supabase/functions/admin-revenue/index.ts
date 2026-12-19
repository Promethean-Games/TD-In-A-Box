import { createAdminRevenueHandler } from '../_shared/admin-revenue.ts';
import { serveHandler } from '../_shared/billing-http.ts';

serveHandler(createAdminRevenueHandler(Deno.env, fetch));
