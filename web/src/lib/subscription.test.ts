import { describe, expect, it } from 'vitest';
import {
  getModifiedEliminationRaceCap,
  getTierLimit,
  getTierPriceShortLabel,
  getTournamentPlayerLimit,
  getTournamentPayoutPositionLimit,
  canRegisterTournamentPlayer,
  hasEntitlement,
  resolveAccessTier
} from './subscription';

describe('subscription entitlement catalog', () => {
  it('models internal access separately from customer tiers', () => {
    expect(resolveAccessTier('PLATFORM_ADMIN', 'PRO_PLUS')).toBe('INTERNAL');
  });

  it('gates paid tournament formats and broadcast tiers centrally', () => {
    expect(hasEntitlement('BASIC', 'tournament.modified')).toBe(false);
    expect(hasEntitlement('PRO', 'tournament.modified')).toBe(true);
    expect(hasEntitlement('PRO', 'broadcast.tdtv')).toBe(false);
    expect(hasEntitlement('PRO_PLUS', 'broadcast.tdtv')).toBe(true);
  });

  it('gates instant replay and highlights to Pro+ and Venue', () => {
    const replayEntitlements = [
      'broadcast.instant_replay',
      'broadcast.replay_slow_motion',
      'broadcast.highlights.local',
      'broadcast.highlight_reels.local'
    ] as const;
    for (const entitlement of replayEntitlements) {
      expect(hasEntitlement('BASIC', entitlement)).toBe(false);
      expect(hasEntitlement('PRO', entitlement)).toBe(false);
      expect(hasEntitlement('PRO_PLUS', entitlement)).toBe(true);
      expect(hasEntitlement('VENUE', entitlement)).toBe(true);
      expect(hasEntitlement('INTERNAL', entitlement)).toBe(true);
    }
  });

  it('exposes source-of-truth limits and pricing', () => {
    expect(getTierLimit('BASIC', 'savedTournamentRecords')).toBe(5);
    expect(getTierLimit('PRO', 'templates')).toBe(5);
    expect(getTierLimit('PRO_PLUS', 'accounts')).toBe(2);
    expect(getTierLimit('VENUE', 'accounts')).toBe(3);
    expect(getTierPriceShortLabel('VENUE')).toBe('$24.99/mo');
  });

  it('uses a single race cap policy for paid custom race tiers', () => {
    expect(getModifiedEliminationRaceCap('BASIC')).toBe(1);
    expect(getModifiedEliminationRaceCap('PRO')).toBe(10);
    expect(getModifiedEliminationRaceCap('PRO_PLUS')).toBe(10);
  });

  it('exposes tournament participant capacities independently from bracket size', () => {
    expect(getTournamentPlayerLimit('BASIC')).toBe(16);
    expect(getTournamentPlayerLimit('PRO')).toBe(32);
    expect(getTournamentPlayerLimit('PRO_PLUS')).toBe(48);
    expect(getTournamentPlayerLimit('VENUE')).toBe(128);
    expect(getTournamentPlayerLimit('INTERNAL')).toBeNull();
  });

  it.each([
    ['BASIC', 16],
    ['PRO', 32],
    ['PRO_PLUS', 48],
    ['VENUE', 128]
  ] as const)('enforces the %s tournament participant boundary', (tier, limit) => {
    expect(canRegisterTournamentPlayer(tier, limit - 1)).toBe(true);
    expect(canRegisterTournamentPlayer(tier, limit)).toBe(false);
    expect(canRegisterTournamentPlayer(tier, limit + 1)).toBe(false);
  });

  it('limits Venue payout positions without changing other tiers', () => {
    expect(getTournamentPayoutPositionLimit('VENUE')).toBe(24);
    for (const tier of ['BASIC', 'PRO', 'PRO_PLUS', 'INTERNAL'] as const) {
      expect(getTournamentPayoutPositionLimit(tier)).toBeNull();
    }
  });
});
