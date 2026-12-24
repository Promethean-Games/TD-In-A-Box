import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BroadcastPlatformLogoImages } from './BroadcastPlatformLogos';
import type { ResolvedPlatformBroadcastOverlay } from '@/lib/platformBroadcastOverlays';

describe('platform broadcast logos', () => {
  const overlays: ResolvedPlatformBroadcastOverlay[] = [
    {
      placement_id: 'logo-left', placement_name: 'TDTV Network', position: 'top-left',
      asset_path: 'images/tdtv-network-logo.png', assetUrl: '/images/tdtv-network-logo.png',
      enabled: true, updated_at: '', updated_by: null
    },
    {
      placement_id: 'logo-right', placement_name: 'Promethean Games', position: 'top-right',
      asset_path: 'images/promethean-games-logo.png', assetUrl: '/images/promethean-games-logo.png',
      enabled: true, updated_at: '', updated_by: null
    }
  ];

  it('renders both configured logos in their independent positions', () => {
    const markup = renderToStaticMarkup(<BroadcastPlatformLogoImages overlays={overlays} />);
    expect(markup).toContain('broadcast-platform-logo--top-left');
    expect(markup).toContain('/images/tdtv-network-logo.png');
    expect(markup).toContain('broadcast-platform-logo--top-right');
    expect(markup).toContain('/images/promethean-games-logo.png');
  });

  it('respects disabled and removed placements', () => {
    const markup = renderToStaticMarkup(<BroadcastPlatformLogoImages overlays={[
      { ...overlays[0], enabled: false },
      { ...overlays[1], assetUrl: null }
    ]} />);
    expect(markup).not.toContain('<img');
  });

  it('places status in the top-left logo slot and retains status without a logo', () => {
    const markup = renderToStaticMarkup(<BroadcastPlatformLogoImages overlays={overlays} status={<span>LIVE</span>} />);
    expect(markup).toContain('broadcast-platform-logo-status__image');
    expect(markup.indexOf('tdtv-network-logo.png')).toBeLessThan(markup.indexOf('LIVE'));
    const fallback = renderToStaticMarkup(<BroadcastPlatformLogoImages overlays={[]} status={<span>LIVE</span>} />);
    expect(fallback).toContain('LIVE');
    expect(fallback).not.toContain('<img');
  });
});
