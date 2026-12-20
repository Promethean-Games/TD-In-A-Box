import { playerRegistrationHandler } from '../_shared/player-registration.ts';

Deno.serve(playerRegistrationHandler(Deno.env, fetch));
