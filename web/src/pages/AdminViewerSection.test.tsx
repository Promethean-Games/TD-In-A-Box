import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AdminViewerSection } from './AdminConsole';

describe('current viewer administration', () => {
  it('counts guests and signed-in sessions while showing identities only for signed-in viewers', () => {
    const markup = renderToStaticMarkup(<AdminViewerSection error="" viewers={[
      { broadcast_id: 'b', channel_number: '12', title: 'Final', user_id: 'u', display_name: 'Viewer Name', email: 'viewer@example.invalid' },
      { broadcast_id: 'b', channel_number: '12', title: 'Final', user_id: null, display_name: 'Signed-in viewer', email: null }
    ]} />);
    expect(markup).toContain('2 total');
    expect(markup).toContain('Viewer Name');
    expect(markup).toContain('viewer@example.invalid');
    expect(markup).toContain('Channel 12');
    expect(markup).not.toContain('<td>Signed-in viewer</td>');
  });

  it('distinguishes an empty list from an unavailable count', () => {
    expect(renderToStaticMarkup(<AdminViewerSection error="" viewers={[]} />)).toContain('0 total');
    const unavailable = renderToStaticMarkup(<AdminViewerSection error="Access denied" viewers={null} />);
    expect(unavailable).toContain('Unavailable');
    expect(unavailable).toContain('Access denied');
    expect(unavailable).not.toContain('0 total');
  });
});
