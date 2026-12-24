export const TDTV_PUBLIC_ORIGIN = import.meta.env.VITE_TDTV_PUBLIC_ORIGIN || 'https://watchtdtv.com';

const TDTV_PUBLIC_HOSTNAMES = new Set(['watchtdtv.com', 'www.watchtdtv.com']);

export function isTdtvPublicHostname(hostname: string): boolean {
  return TDTV_PUBLIC_HOSTNAMES.has(hostname.trim().toLowerCase().replace(/\.$/, ''));
}

export function isStandaloneTdtvSite(hostname: string, publicBuild = false): boolean {
  return publicBuild || isTdtvPublicHostname(hostname);
}

export function getTdtvPublicChannelUrl(channelId?: string | null): string {
  return channelId
    ? `${TDTV_PUBLIC_ORIGIN}/#/tdtv/channel/${encodeURIComponent(channelId)}`
    : `${TDTV_PUBLIC_ORIGIN}/`;
}

export function openTdtvChannel(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}
