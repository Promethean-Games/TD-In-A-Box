import { adminDirectorPasswordResetHandler } from '../_shared/admin-director-password-reset.ts';

Deno.serve(adminDirectorPasswordResetHandler(Deno.env, fetch));
