import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { BroadcastOverlayFrame } from '@/lib/broadcast';
import BroadcastPreviewOverlay from './BroadcastPreviewOverlay';

vi.mock('./BroadcastPlatformLogos', () => ({ default: () => <div>Platform logos</div> }));

const race: BroadcastOverlayFrame = {
  id: 'race',
  kind: 'RACE',
  label: 'Race',
  durationSeconds: 10,
  title: 'Round 1',
  subtitle: 'Table 1',
  matchLabel: 'Round 1 • Match 1',
  raceTo: 2,
  players: [{ id: 'a', name: 'Alice', score: 2 }, { id: 'b', name: 'Bob', score: 1 }],
  showScores: true
};

describe('broadcast preview overlay', () => {
  it('renders the live race data and platform logos', () => {
    const markup = renderToStaticMarkup(<BroadcastPreviewOverlay frame={race} />);
    expect(markup).toContain('Platform logos');
    expect(markup).toContain('Alice');
    expect(markup).toContain('Bob');
    expect(markup).not.toContain('>2</span>');
    expect(markup).toContain('Round 1 • Match 1');
    expect(markup).toContain('<span>Race to</span><strong>2</strong>');
    expect(markup).not.toContain('Player A');
  });

  it('renders sponsor graphics and clears the active overlay when there is no frame', () => {
    const frame: BroadcastOverlayFrame = {
      ...race, kind: 'SPONSOR', title: 'Sponsor', logoDataUrl: 'data:image/png;base64,abc', players: undefined
    };
    const markup = renderToStaticMarkup(<BroadcastPreviewOverlay frame={frame} />);
    expect(markup).toContain('Sponsor logo');
    expect(markup).toContain('Table 1');
    expect(renderToStaticMarkup(<BroadcastPreviewOverlay frame={null} />)).toBe('<div>Platform logos</div>');
  });
});
