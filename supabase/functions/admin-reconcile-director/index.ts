import { adminDirectorReconcileHandler } from '../_shared/admin-director-reconcile.ts';

Deno.serve(adminDirectorReconcileHandler(Deno.env, fetch));
