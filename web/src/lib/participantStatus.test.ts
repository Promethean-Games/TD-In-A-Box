import { describe, expect, it } from 'vitest';
import { participantRaceTo, type ParticipantStatus } from './participantStatus';

const status: ParticipantStatus = {
  tournamentName: 'Open', playerName: 'Alice', venue: null, game: '9 Ball', status: 'ACTIVE',
  match: { id: 'm', state: 'READY', opponent: 'Bob', table: '3', round: 3, stage: 'LOSERS' },
  raceSettings: {
    format: 'MODIFIED_ELIMINATION', winnersRaceTo: 4, losersRaceTo: 2, raceShiftStartRound: 3,
    winnersRaceToAfterShift: 3, losersRaceToAfterShift: 1
  }
};

describe('participant race', () => {
  it('uses the existing shifted race rules for the current match', () => {
    expect(participantRaceTo(status)).toBe(1);
    expect(participantRaceTo({ ...status, match: { ...status.match!, round: 2 } })).toBe(2);
    expect(participantRaceTo({ ...status, match: { ...status.match!, stage: 'WINNERS' } })).toBe(3);
  });

  it('does not guess when race settings or the match round are missing', () => {
    expect(participantRaceTo({ ...status, raceSettings: undefined })).toBeNull();
    expect(participantRaceTo({ ...status, match: { ...status.match!, round: undefined } })).toBeNull();
  });
});
