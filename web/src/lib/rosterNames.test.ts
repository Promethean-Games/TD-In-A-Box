import { describe, expect, it } from 'vitest';
import { getNumberedRosterName, hasRosterName } from './rosterNames';

describe('roster names', () => {
  it('detects names with case and whitespace differences', () => {
    expect(hasRosterName(['Alan Smith'], '  alan   smith  ')).toBe(true);
    expect(hasRosterName(['Alan Smith'], 'Alan Jones')).toBe(false);
    expect(hasRosterName(['Alan'], ' ')).toBe(false);
  });

  it('finds the first available suffix without creating another duplicate', () => {
    expect(getNumberedRosterName(['Alan'], 'Alan')).toBe('Alan2');
    expect(getNumberedRosterName(['Alan', 'alan2', 'Alan3'], 'Alan')).toBe('Alan4');
    expect(getNumberedRosterName(['Alan', 'Alan2', 'Alan4'], 'Alan')).toBe('Alan3');
  });
});
