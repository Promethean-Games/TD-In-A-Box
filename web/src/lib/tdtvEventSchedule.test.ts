import { describe, expect, it } from 'vitest';
import { formatScheduledTime, scheduleStatus, type ScheduledEvent } from './tdtvEventSchedule';

const event: ScheduledEvent = {
  tournamentId: 'match', eventType: 'STANDALONE_MATCH', title: 'Alice vs. Bob',
  scheduledStart: '2027-01-01T18:00:00Z', venue: 'Hall', location: 'Kyle, TX',
  gameType: '9-Ball', players: [{ name: 'Alice', raceTo: 7 }, { name: 'Bob', raceTo: 9 }],
  channelId: null, broadcastId: null, status: 'SCHEDULED'
};

describe('public event schedule', () => {
  it('uses the scheduled time only for non-live statuses', () => {
    const start = Date.parse(event.scheduledStart);
    expect(scheduleStatus(event, start - 16 * 60_000)).toBe('UPCOMING');
    expect(scheduleStatus(event, start - 15 * 60_000)).toBe('STARTING SOON');
    expect(scheduleStatus(event, start + 1)).toBe('AWAITING BROADCAST');
    expect(scheduleStatus({ ...event, status: 'LIVE' }, start - 100_000)).toBe('LIVE');
    expect(scheduleStatus({ ...event, status: 'INTERRUPTED' }, start + 100_000)).toBe('INTERRUPTED');
  });

  it('formats the same instant in the viewer time zone with a zone designation', () => {
    expect(formatScheduledTime(event.scheduledStart, 'America/Chicago')).toMatch(/12:00.*CST/i);
    expect(formatScheduledTime(event.scheduledStart, 'America/New_York')).toMatch(/1:00.*EST/i);
  });
});
