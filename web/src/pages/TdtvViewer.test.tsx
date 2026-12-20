import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TdtvViewer from './TdtvViewer';

describe('TDTV viewer branding', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('displays the supplied TDTV and Promethean logos and subheader', () => {
    vi.stubGlobal('window', {
      location: { hostname: 'watchtdtv.com' },
      localStorage: { getItem: () => null, setItem: () => undefined }
    });
    const markup = renderToStaticMarkup(
      <StaticRouter location="/"><TdtvViewer /></StaticRouter>
    );
    expect(markup).toContain('images/tdtv-header-logo.png');
    expect(markup).toContain('images/promethean-header-logo.png');
    expect(markup).toContain('Live Billiards Tournaments');
    expect(markup).not.toContain('TDIAB');
  });
});
