import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it } from 'vitest';
import TournamentSetup from './TournamentSetup';

describe('tournament setup', () => {
  it('offers ToC enrollment before the tournament details', () => {
    const markup = renderToStaticMarkup(
      <StaticRouter location="/tournament/new"><TournamentSetup /></StaticRouter>
    );
    expect(markup).toContain('Include this tournament in a Tournament of Champions season');
    expect(markup.indexOf('Include this tournament')).toBeLessThan(markup.indexOf('Tournament Name'));
  });

  it('offers pool game, city and state independently of bracket format', () => {
    const markup = renderToStaticMarkup(
      <StaticRouter location="/tournament/new"><TournamentSetup /></StaticRouter>
    );
    expect(markup).toContain('Bracket Format');
    expect(markup).toContain('id="game-format"');
    expect(markup).toContain('>8 Ball</option>');
    expect(markup).toContain('>9 Ball</option>');
    expect(markup).toContain('>10 Ball</option>');
    expect(markup).toContain('id="city"');
    expect(markup).toContain('id="state"');
  });
});
