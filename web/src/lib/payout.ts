export interface PayoutGroupInput {
  recipients: number;
  allocation: number;
}

export interface PayoutGroupResult extends PayoutGroupInput {
  firstPosition: number;
  individualCents: number;
  totalCents: number;
}

export type PayoutResult =
  | { ok: false; error: string }
  | { ok: true; groups: PayoutGroupResult[]; firstAdjustmentCents: number; totalCents: number };

// Allocations are basis points in percentage mode, or group totals in cents in fixed mode.
export function calculatePayoutGroups(
  poolCents: number,
  groups: PayoutGroupInput[],
  mode: 'percentage' | 'fixed' = 'percentage'
): PayoutResult {
  if (!Number.isSafeInteger(poolCents) || poolCents < 0 || poolCents > 1_000_000_000) {
    return { ok: false, error: 'Prize pool must be between $0 and $10,000,000 in whole cents.' };
  }
  if (!groups.length || groups[0].recipients !== 1 || groups.some((group) =>
    !Number.isSafeInteger(group.recipients) || group.recipients < 1 || group.recipients > 128 ||
    !Number.isSafeInteger(group.allocation) || group.allocation < 0
  )) {
    return { ok: false, error: 'Payout groups must have positive recipient counts and non-negative whole allocations; first place must have one recipient.' };
  }
  const totalAllocation = groups.reduce((sum, group) => sum + group.allocation, 0);
  if (!Number.isSafeInteger(totalAllocation) || totalAllocation !== (mode === 'percentage' ? 10000 : poolCents)) {
    return { ok: false, error: mode === 'percentage' ? 'Payout percentages must total 100%.' : 'Fixed payout allocations must equal the prize pool.' };
  }

  let position = 1;
  const results = groups.map((group, index): PayoutGroupResult => {
    const firstPosition = position;
    position += group.recipients;
    const numerator = mode === 'percentage' ? poolCents * group.allocation : group.allocation;
    const denominator = (mode === 'percentage' ? 10000 : 1) * group.recipients;
    const dollars = index === 0 ? 0 : Math.floor((numerator + denominator * 50) / (denominator * 100));
    const individualCents = dollars * 100;
    return { ...group, firstPosition, individualCents, totalCents: individualCents * group.recipients };
  });
  const remaining = poolCents - results.slice(1).reduce((sum, group) => sum + group.totalCents, 0);
  if (remaining < 0) return { ok: false, error: 'Rounded payouts exceed the prize pool.' };
  results[0].individualCents = remaining;
  results[0].totalCents = remaining;
  if (poolCents > 0 && results.some((group) => group.individualCents === 0)) {
    return { ok: false, error: 'The prize pool is too small to pay every selected position after rounding.' };
  }
  if (results.some((group, index) => index > 0 && results[index - 1].individualCents < group.individualCents)) {
    return { ok: false, error: 'Rounded payouts do not preserve placement order; adjust the distribution or prize pool.' };
  }
  const firstNumerator = mode === 'percentage' ? poolCents * groups[0].allocation : groups[0].allocation;
  const firstDenominator = mode === 'percentage' ? 10000 : 1;
  const intendedFirstCents = Math.floor((firstNumerator + firstDenominator / 2) / firstDenominator);
  return { ok: true, groups: results, firstAdjustmentCents: remaining - intendedFirstCents, totalCents: poolCents };
}

export function doubleEliminationPlacementGroups(participants: number): number[] {
  const groups: number[] = [];
  let remaining = participants;
  let groupSize = 1;
  while (remaining > 0) {
    const count = Math.min(groupSize, remaining);
    groups.push(count);
    remaining -= count;
    if (groups.length >= 4 && groups.length % 2 === 0) groupSize *= 2;
  }
  return groups;
}

export function singleEliminationPlacementGroups(participants: number): number[] {
  const groups: number[] = [];
  let remaining = participants;
  let groupSize = 1;
  while (remaining > 0) {
    const count = Math.min(groupSize, remaining);
    groups.push(count);
    remaining -= count;
    if (groups.length >= 2) groupSize *= 2;
  }
  return groups;
}
