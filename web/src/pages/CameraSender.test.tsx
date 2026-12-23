import { renderToStaticMarkup } from 'react-dom/server';
import { Route, Routes } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it } from 'vitest';
import CameraSender from './CameraSender';

function renderCamera(location: string) {
  return renderToStaticMarkup(
    <StaticRouter location={location}>
      <Routes>
        <Route path="/camera-link/:pairCode" element={<CameraSender />} />
      </Routes>
    </StaticRouter>
  );
}

describe('remote camera page', () => {
  it('keeps pairing, status and preview controls without the removed information panels', () => {
    const markup = renderCamera('/camera-link/abc234');

    expect(markup).toContain('Remote Camera');
    expect(markup).toContain('images/tdtv-header-logo.png');
    expect(markup).toContain('Live Billiards Tournaments');
    expect(markup).not.toContain('TDIAB');
    expect(markup).toContain('Waiting to connect');
    expect(markup).toContain('Connect Camera');
    expect(markup).toContain('aria-label="Pair code"');
    expect(markup).toContain('inputMode="text"');
    expect(markup).toContain('value="ABC234"');
    expect(markup).toContain('Camera Preview');
    expect(markup).toContain('camera-sender-preview');
    expect(markup).toContain('playsinline=""');
    expect(markup).toContain('Full screen');
    expect(markup).toMatch(/camera-preview-fullscreen-shell[^]*camera-preview-fullscreen"[^]*Full screen/);
    expect(markup).toContain('aria-pressed="false"');
    expect(markup).not.toContain('Setup Guide');
    expect(markup).not.toContain('Connection diagnostics');
    expect(markup).not.toContain('Current link health');
    expect(markup).not.toContain('Advanced / Troubleshooting');
    expect(markup).not.toContain('Remote camera navigation');
  });
});
