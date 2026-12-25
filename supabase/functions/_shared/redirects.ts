import { HttpError } from './billing-http.ts';
import type { Environment } from './billing-http.ts';

const productionProject = 'https://krzzosdfqsnanaffrbps.supabase.co';

export function redirectUrl(env: Environment, name: string, productionDefault?: string): string {
  const project = env.get('SUPABASE_URL')?.trim().replace(/\/$/, '');
  const configuredEnvironment = env.get('APP_ENV')?.trim();
  // Legacy production deployments did not set APP_ENV.
  const environment = configuredEnvironment || (project === productionProject ? 'production' : '');
  if (!['production', 'staging', 'development'].includes(environment)) {
    throw new HttpError(503, 'Redirect environment is not configured.');
  }
  if (environment !== 'production' && project === productionProject) {
    throw new HttpError(503, 'Redirect environment does not match the Supabase project.');
  }
  if (environment === 'production' && project !== productionProject) {
    throw new HttpError(503, 'Production redirects require the production Supabase project.');
  }
  const value = env.get(name)?.trim() || (environment === 'production' ? productionDefault : undefined);
  if (!value) throw new HttpError(503, `${name} is not configured.`);
  let url: URL;
  try { url = new URL(value); } catch { throw new HttpError(503, `Invalid ${name}.`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
      (environment !== 'production' &&
        (url.hostname === 'watchtdtv.com' || url.hostname.endsWith('.watchtdtv.com')))) {
    throw new HttpError(503, `Invalid ${name}.`);
  }
  return url.href;
}
