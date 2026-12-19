import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it } from 'vitest';
import AdminConsole from '@/pages/AdminConsole';

describe('director administration', () => {
  it('exposes director management under Operations and supports its deep link', () => {
    const markup = renderToStaticMarkup(<StaticRouter location="/admin/directors"><AdminConsole /></StaticRouter>);
    expect(markup).toMatch(/aria-label="Operations"[\s\S]*?<span>Directors<\/span>/);
    expect(markup).toContain('<h1 class="admin-page-title">Directors</h1>');
    expect(markup).toContain('Invite director');
    expect(markup).toContain('does not cancel billing subscriptions');
  });
});
