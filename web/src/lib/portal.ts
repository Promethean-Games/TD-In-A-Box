export type PortalTarget = 'app' | 'directors' | 'admin' | 'tdtv' | 'players';

const PORTAL_TARGETS = new Set<PortalTarget>(['app', 'directors', 'admin', 'tdtv', 'players']);

export function resolvePortalTarget(hostname: string, configuredTarget?: string): PortalTarget {
  if (configuredTarget && PORTAL_TARGETS.has(configuredTarget as PortalTarget)) {
    return configuredTarget as PortalTarget;
  }

  const normalizedHostname = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (normalizedHostname === 'watchtdtv.com' || normalizedHostname === 'www.watchtdtv.com') {
    return 'tdtv';
  }
  if (normalizedHostname === 'app.watchtdtv.com') return 'directors';
  if (normalizedHostname === 'players.watchtdtv.com') return 'players';
  if (normalizedHostname === 'admin.watchtdtv.com') return 'admin';
  return 'app';
}

export function usesPathBasedRouting(hostname: string, configuredTarget?: string): boolean {
  const target = resolvePortalTarget(hostname, configuredTarget);
  return target === 'directors' || target === 'admin';
}
