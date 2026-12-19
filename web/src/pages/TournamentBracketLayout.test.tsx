import { renderToStaticMarkup } from 'react-dom/server';
import { Route, Routes } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useState: (initial: unknown) => react.useState(initial === 'ROSTER' ? 'BRACKET' : initial)
  };
});

import Tournament from './Tournament';

describe('tournament bracket layout', () => {
  it('places match control before the independently expandable bracket sections', () => {
    const markup = renderToStaticMarkup(
      <StaticRouter location="/tournament/test">
        <Routes>
          <Route path="/tournament/:id" element={<Tournament />} />
        </Routes>
      </StaticRouter>
    );

    const matchControl = markup.indexOf('Match Control');
    const setup = markup.indexOf('Bracket Setup');
    const bracket = markup.indexOf('Tournament Bracket');

    expect(matchControl).toBeGreaterThan(-1);
    expect(setup).toBeGreaterThan(matchControl);
    expect(bracket).toBeGreaterThan(setup);
    expect(markup).toMatch(/<details class="bracket-setup-card[^"]*"><summary[^>]*>.*?Bracket Setup/);
    expect(markup).toMatch(/<details class="bracket-stage-card bracket-accordion"><summary[^>]*>.*?Tournament Bracket/);
    expect(markup).toContain('Create Bracket');
    expect(markup).toContain('Full Screen');
  });
});
