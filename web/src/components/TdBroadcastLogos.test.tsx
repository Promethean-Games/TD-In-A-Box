import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import TdBroadcastLogos from './TdBroadcastLogos';
import BroadcastPreviewOverlay from './BroadcastPreviewOverlay';

vi.mock('@/lib/tdBroadcastLogos', () => ({
  tdLogoUrl: (path: string | null) => path ? `https://assets.example/${path}` : null
}));
vi.mock('./BroadcastPlatformLogos', () => ({ default: () => <div>Platform logos</div> }));

describe('director logo placements', () => {
  const logos = { top_center_path: 'top.png', bottom_right_path: 'bottom.webp' };
  it('renders independent top-center and lower-right logos', () => {
    const markup = renderToStaticMarkup(<TdBroadcastLogos logos={logos} />);
    expect(markup).toContain('td-broadcast-logo--top');
    expect(markup).toContain('https://assets.example/top.png');
    expect(markup).toContain('td-broadcast-logo--bottom');
    expect(markup).toContain('https://assets.example/bottom.webp');
  });
  it('shows TD and platform logos together in the broadcast preview', () => {
    const markup = renderToStaticMarkup(<BroadcastPreviewOverlay frame={null} tdLogos={logos} />);
    expect(markup).toContain('Platform logos');
    expect(markup).toContain('top.png');
    expect(markup).toContain('bottom.webp');
    expect(renderToStaticMarkup(<TdBroadcastLogos logos={null} />)).toBe('');
  });
});
