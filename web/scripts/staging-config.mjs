export function validateStaging(env) {
  const required = ['STAGING_SUPABASE_URL', 'STAGING_SUPABASE_ANON_KEY',
    'STAGING_SUPABASE_PROJECT_REF', 'PRODUCTION_SUPABASE_PROJECT_REF',
    'STAGING_TDTV_ORIGIN', 'STAGING_DIRECTOR_ORIGIN', 'STAGING_ADMIN_ORIGIN'];
  const missing = required.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Missing explicit staging configuration: ${missing.join(', ')}`);
  const stagingRef = env.STAGING_SUPABASE_PROJECT_REF.trim().toLowerCase();
  const productionRef = env.PRODUCTION_SUPABASE_PROJECT_REF.trim().toLowerCase();
  if (!/^[a-z0-9]{20}$/.test(stagingRef) || !/^[a-z0-9]{20}$/.test(productionRef) ||
      stagingRef === productionRef) throw new Error('Staging and production project references must be distinct Supabase project refs.');
  const url = new URL(env.STAGING_SUPABASE_URL);
  if (url.protocol !== 'https:' || url.hostname !== `${stagingRef}.supabase.co` ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password || url.port) {
    throw new Error('STAGING_SUPABASE_URL must be the exact HTTPS staging project origin.');
  }
  const key = env.STAGING_SUPABASE_ANON_KEY.trim();
  if (key.startsWith('sb_secret_')) throw new Error('Staging requires a public Supabase key, not a secret key.');
  if (key.includes('.')) {
    let claims;
    try { claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')); }
    catch { throw new Error('Invalid staging JWT key.'); }
    if (claims.role !== 'anon' || claims.ref !== stagingRef) {
      throw new Error('Staging JWT must be an anon key for the staging project.');
    }
  } else if (!key.startsWith('sb_publishable_')) {
    throw new Error('Staging requires an anon JWT or publishable key.');
  }
  const origins = required.slice(4).map((name) => {
    const origin = new URL(env[name]);
    if (origin.protocol !== 'https:' || origin.origin !== env[name] ||
        origin.hostname === 'watchtdtv.com' || origin.hostname.endsWith('.watchtdtv.com') ||
        !origin.hostname.endsWith('.pages.dev')) {
      throw new Error(`${name} must be an explicit Cloudflare Pages HTTPS origin, not a production domain.`);
    }
    return origin.origin;
  });
  if (new Set(origins).size !== origins.length) throw new Error('Staging portal origins must be distinct.');
  return { url: url.origin, key, viewer: origins[0], director: origins[1], admin: origins[2] };
}
