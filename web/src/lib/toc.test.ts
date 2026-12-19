import { describe, expect, it } from 'vitest';
import { getTocStandings, tournamentFallsInSeason, type TocSeason } from './toc';
import { normalizeTournament, type Player, type Tournament } from './tournament';

const season: TocSeason = {
  id: 'season', owner_id: 'director', name: 'Season', starts_on: '2026-01-01', ends_on: '2026-12-31',
  appearances_required: 2, podiums_required: 1, podium_cutoff: 4, qualification_rule: 'BOTH',
  revision: 1, created_at: '', updated_at: ''
};

function player(id: string, universalProfileId: string | null): Player {
  return {
    id, universalProfileId, displayName: `Player ${id}`, entryOrder: 1, seed: 1,
    status: 'ACTIVE', wins: 0, losses: 0, eliminated: false,
    identityMode: universalProfileId ? 'LINKED' : 'LOCAL_ONLY'
  };
}

function tournament(id: string, overrides: Partial<Tournament> = {}): Tournament {
  return normalizeTournament({
    id, name: id, date: new Date(2026, 5, 15, 12).toISOString(),
    status: 'COMPLETED', tocSeasonId: 'season', players: [
      player(`${id}-a`, 'a'), player(`${id}-b`, 'b'), player(`${id}-local`, null)
    ],
    tocPlacements: [`${id}-local`, `${id}-a`, `${id}-b`], ...overrides
  })!;
}

describe('ToC qualifications', () => {
  it('counts completed enrolled events by linked identity and includes the configured cutoff', () => {
    const first = tournament('first');
    const second = tournament('second', { tocPlacements: ['second-local', 'second-b', 'second-a'] });
    const standings = getTocStandings({ ...season, podium_cutoff: 2 }, [first, second]);
    expect(standings.map(({ id, appearances, podiums, qualified }) => ({ id, appearances, podiums, qualified }))).toEqual([
      { id: 'a', appearances: 2, podiums: 1, qualified: true },
      { id: 'b', appearances: 2, podiums: 1, qualified: true }
    ]);
  });

  it('supports either requirement and ignores drafts, templates, other seasons and out-of-range events', () => {
    const entries = [
      tournament('one'),
      tournament('draft', { status: 'ACTIVE' }),
      tournament('template', { isTemplate: true }),
      tournament('other', { tocSeasonId: 'other' }),
      tournament('outside', { date: new Date(2027, 0, 1, 12).toISOString() })
    ];
    const standings = getTocStandings({ ...season, qualification_rule: 'EITHER', podium_cutoff: 2 }, entries);
    expect(standings.find((entry) => entry.id === 'a')).toMatchObject({ appearances: 1, podiums: 1, qualified: true });
    expect(standings.find((entry) => entry.id === 'b')).toMatchObject({ appearances: 1, podiums: 0, qualified: false });
  });

  it('keeps podiums pending until distinct final places are confirmed', () => {
    for (const placements of [[], ['one-a'], ['one-a', 'one-a', 'one-b'], ['one-a', 'one-b', 'unknown']]) {
      const standings = getTocStandings(season, [tournament('one', { tocPlacements: placements })]);
      expect(standings.every((entry) => entry.podiums === 0 && entry.pendingPlacements === 1)).toBe(true);
    }
  });

  it('counts a linked identity only once per event even if entered twice', () => {
    const entries = [player('a1', 'a'), player('a2', 'a'), player('b', 'b')];
    const event = tournament('dup', { players: entries, tocPlacements: ['a2', 'b', 'a1'] });
    expect(getTocStandings({ ...season, podium_cutoff: 1 }, [event]).find((entry) => entry.id === 'a'))
      .toMatchObject({ appearances: 1, podiums: 1 });
  });

  it('uses inclusive season dates and rejects missing dates', () => {
    expect(tournamentFallsInSeason({ date: new Date(2026, 0, 1, 12).toISOString() }, season)).toBe(true);
    expect(tournamentFallsInSeason({ date: new Date(2026, 11, 31, 12).toISOString() }, season)).toBe(true);
    expect(tournamentFallsInSeason({ date: undefined }, season)).toBe(false);
    expect(tournamentFallsInSeason({ date: '2027-01-01T04:30:00Z', tocEventDate: '2026-12-31' }, season)).toBe(true);
  });

  it('preserves enrollment and placements through tournament normalization', () => {
    const event = tournament('saved', { tocEventDate: '2026-06-15' });
    expect(normalizeTournament(JSON.parse(JSON.stringify(event)))).toMatchObject({
      tocSeasonId: 'season', tocEventDate: '2026-06-15', tocPlacements: ['saved-local', 'saved-a', 'saved-b']
    });
  });
});
