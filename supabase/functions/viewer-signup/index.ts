import { viewerSignupHandler } from '../_shared/viewer-signup.ts';

Deno.serve(viewerSignupHandler(Deno.env, fetch));
