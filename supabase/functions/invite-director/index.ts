import { directorInvitationHandler } from '../_shared/director-invitation.ts';

Deno.serve(directorInvitationHandler(Deno.env, fetch));
