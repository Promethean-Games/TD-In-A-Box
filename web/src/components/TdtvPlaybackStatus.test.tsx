import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TdtvPlaybackControlLabel, TdtvPlaybackPill } from './TdtvPlaybackStatus';

describe('TDTV playback indicators', () => {
  it('shows instant replay instead of live on both indicators', () => {
    const props = { isLobbyChannel: false, isVideoReady: true, isReplay: true };
    const pill = renderToStaticMarkup(<TdtvPlaybackPill {...props} />);
    const controls = renderToStaticMarkup(<TdtvPlaybackControlLabel {...props} />);
    expect(pill).toContain('INSTANT REPLAY');
    expect(pill).toContain('live-pill--replay');
    expect(controls).toContain('INSTANT REPLAY');
    expect(controls).toContain('is-replay');
    expect(pill).not.toContain('> LIVE');
  });

  it('returns to live and preserves waiting and lobby states', () => {
    expect(renderToStaticMarkup(<TdtvPlaybackPill isLobbyChannel={false} isVideoReady isReplay={false} />)).toContain('LIVE');
    expect(renderToStaticMarkup(<TdtvPlaybackPill isLobbyChannel={false} isVideoReady={false} isReplay />)).toContain('WAITING FOR LIVE');
    expect(renderToStaticMarkup(<TdtvPlaybackPill isLobbyChannel isVideoReady isReplay />)).toContain('TDTV LOOP');
    expect(renderToStaticMarkup(<TdtvPlaybackControlLabel isLobbyChannel={false} isVideoReady={false} isReplay />)).toContain('STANDBY');
  });
});
