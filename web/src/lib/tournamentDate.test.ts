import { describe, expect, it } from 'vitest';
import { changeLocalTournamentDate, toLocalDateTimeInput } from './tournamentDate';

describe('tournament local dates', () => {
  it('round-trips an event time in the local timezone', () => {
    const saved = '2026-07-14T23:30:00.000Z';
    const original = new Date(saved);
    const expectedLocal = [
      original.getFullYear(),
      String(original.getMonth() + 1).padStart(2, '0'),
      String(original.getDate()).padStart(2, '0')
    ].join('-') + `T${String(original.getHours()).padStart(2, '0')}:${String(original.getMinutes()).padStart(2, '0')}`;

    expect(toLocalDateTimeInput(saved)).toBe(expectedLocal);
    expect(new Date(toLocalDateTimeInput(saved)).toISOString()).toBe(saved);
    const changed = new Date(changeLocalTournamentDate(saved, '2026-12-14'));
    expect([changed.getFullYear(), changed.getMonth(), changed.getDate()]).toEqual([2026, 11, 14]);
    expect([changed.getHours(), changed.getMinutes()]).toEqual([original.getHours(), original.getMinutes()]);
  });

  it('handles invalid dates without throwing when loading a template', () => {
    expect(toLocalDateTimeInput('not a date')).toBe('');
    expect(() => changeLocalTournamentDate('not a date', '2026-07-14')).toThrow('Invalid tournament date');
  });
});
