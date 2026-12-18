import { describe, expect, it } from 'vitest';
import fixtures from '../../../test-fixtures/payout-policy.json';
import { calculatePayoutGroups, doubleEliminationPlacementGroups, singleEliminationPlacementGroups } from './payout';
import { buildDefaultPayoutPercentages, normalizeTournament, TournamentEngine, type Tournament } from './tournament';

describe('payout policy', () => {
  it.each(fixtures)('$name', (fixture) => {
    const result = calculatePayoutGroups(fixture.poolCents, fixture.groups, fixture.mode as 'fixed' | 'percentage');
    if (fixture.error) {
      expect(result.ok).toBe(false);
    } else {
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.groups.map((group) => group.individualCents)).toEqual(fixture.expectedCents);
        expect(result.firstAdjustmentCents).toBe(fixture.adjustmentCents);
        expect(result.groups.reduce((sum, group) => sum + group.totalCents, 0)).toBe(fixture.poolCents);
      }
    }
  });

  it('uses standard double elimination placement groups', () => {
    expect(doubleEliminationPlacementGroups(128).slice(0, 9)).toEqual([1, 1, 1, 1, 2, 2, 4, 4, 8]);
    expect(singleEliminationPlacementGroups(128).slice(0, 6)).toEqual([1, 1, 2, 4, 8, 16]);
  });

  it('creates positive default shares for every payout count up to 24', () => {
    for (let count = 1; count <= 24; count += 1) {
      const percentages = buildDefaultPayoutPercentages(count);
      expect(percentages.every((value) => value > 0)).toBe(true);
      expect(percentages.reduce((sum, value) => sum + value, 0)).toBe(100);
      const result = calculatePayoutGroups(1_280_000, percentages.map((value) => ({ recipients: 1, allocation: value * 100 })));
      expect(result.ok, `${count} positions`).toBe(true);
    }
  });

  it('calculates a 128-player 24-position double-elimination payout', () => {
    const result = TournamentEngine.calculatePayouts({
      players: Array.from({ length: 128 }, () => ({})),
      entryFee: 10.01, greenFee: 0.01, format: 'DOUBLE_ELIMINATION',
      payoutPositions: 24, payoutPercentages: buildDefaultPayoutPercentages(24)
    } as Tournament);
    expect(result.calculation?.ok).toBe(true);
    expect(result.payouts).toHaveLength(24);
    expect(Math.round(result.payouts.reduce((sum, payout) => sum + payout.amount, 0) * 100)).toBe(128000);
    expect(new Set(result.payouts.slice(16, 24).map((payout) => payout.amount)).size).toBe(1);
  });

  it('rejects invalid or overallocated payouts', () => {
    expect(calculatePayoutGroups(10000, [{ recipients: 1, allocation: 11000 }]).ok).toBe(false);
    expect(calculatePayoutGroups(10000, [{ recipients: 1, allocation: -1 }]).ok).toBe(false);
    expect(calculatePayoutGroups(100, [
      { recipients: 1, allocation: 0 },
      { recipients: 2, allocation: 10000 }
    ]).ok).toBe(false);
    expect(calculatePayoutGroups(10, [
      { recipients: 1, allocation: 8000 },
      { recipients: 1, allocation: 2000 }
    ]).ok).toBe(false);
  });

  it('uses exact cents for fees, added money and deductions', () => {
    const result = TournamentEngine.calculatePayouts({
      players: [{}, {}], entryFee: 10.01, greenFee: 0.01, addedMoney: 5.37, deductions: 1.02,
      format: 'SINGLE_ELIMINATION', payoutPositions: 1, payoutPercentages: [100]
    } as Tournament);
    expect(result.totalPool).toBe(24.35);
    expect(result.payouts[0].amount).toBe(24.35);
    const restored = normalizeTournament({ addedMoney: 5.37, deductions: 1.02 });
    expect(restored?.addedMoney).toBe(5.37);
    expect(restored?.deductions).toBe(1.02);
  });

  it('rejects a cutoff inside a tied group', () => {
    const result = TournamentEngine.calculatePayouts({
      players: Array.from({ length: 32 }, () => ({})),
      entryFee: 10, greenFee: 0, format: 'DOUBLE_ELIMINATION',
      payoutPositions: 5, payoutPercentages: buildDefaultPayoutPercentages(5)
    } as Tournament);
    expect(result.calculation?.ok).toBe(false);
    if (result.calculation && !result.calculation.ok) expect(result.calculation.error).toContain('cutoff splits');
  });
});
