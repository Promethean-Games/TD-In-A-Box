import { v4 as uuidv4 } from 'uuid';
import { calculatePayoutGroups, doubleEliminationPlacementGroups, singleEliminationPlacementGroups, type PayoutResult } from './payout';
import { canAccessDirectorPortal, getCurrentUser } from './auth';
import { isSupabaseConfigured } from './supabase';
import { hasRosterName } from './rosterNames';

export type TournamentFormat = 'SINGLE_ELIMINATION' | 'DOUBLE_ELIMINATION' | 'CHIP_TOURNAMENT' | 'MODIFIED_ELIMINATION';
export type TournamentEventType = 'STANDARD' | 'STANDALONE_MATCH';
export type PoolGameFormat = '8 Ball' | '9 Ball' | '10 Ball';
export const POOL_GAME_FORMATS: readonly PoolGameFormat[] = ['8 Ball', '9 Ball', '10 Ball'];

export function isPoolGameFormat(value: unknown): value is PoolGameFormat {
  return typeof value === 'string' && POOL_GAME_FORMATS.some((format) => format === value);
}

export function getTournamentCityState(tournament: Pick<Tournament, 'city' | 'state'>): string {
  return [tournament.city?.trim(), tournament.state?.trim()].filter(Boolean).join(', ');
}

export type TournamentSeedMode = 'ENTERED' | 'ALPHABETICAL' | 'RANDOM' | 'MANUAL';
export type TournamentStatus = 'DRAFT' | 'READY' | 'ACTIVE' | 'COMPLETED';
export type MatchState = 'PENDING' | 'READY' | 'IN_PROGRESS' | 'COMPLETE' | 'BYE';
export type MatchStage = 'WINNERS' | 'LOSERS' | 'FINAL' | 'RESET_FINAL' | 'SINGLE';
export type PlayerStatus = 'REGISTERED' | 'ACTIVE' | 'ELIMINATED' | 'COMPLETE';
export type PlayerIdentityMode = 'UNRESOLVED' | 'LINKED' | 'LOCAL_ONLY';

export interface Player {
  id: string;
  displayName: string;
  entryOrder: number;
  seed: number;
  status: PlayerStatus;
  wins: number;
  losses: number;
  eliminated: boolean;
  identityMode: PlayerIdentityMode;
  universalProfileId: string | null;
  email?: string;
  accountStatus?: 'INVITED' | 'VERIFIED' | 'LINKED';
  accountUserId?: string | null;
}

export interface Match {
  id: string;
  round: number;
  slot: number;
  entrants: string[];
  winnerId: string | null;
  loserId: string | null;
  state: MatchState;
  result: { winnerId: string | null; loserId: string | null; score: string } | null;
  stage?: MatchStage;
  winnerDestination?: string | null;
  loserDestination?: string | null;
  sourceDependencies?: string[];
  resolvedDependencies?: string[];
  /** Pinned when race settings change after this match started; otherwise derived from the tournament. */
  raceTo?: number;
  completedAtMs?: number;
}

export function getTournamentMatchQueue(matches: Match[]): Match[] {
  return matches
    .filter((match) => {
      const entrants = match.entrants ?? [];
      return (
        match.state !== 'COMPLETE' &&
        match.state !== 'BYE' &&
        entrants.length === 2 &&
        entrants[0] !== entrants[1] &&
        (match.sourceDependencies ?? []).every((dependency) =>
          (match.resolvedDependencies ?? []).includes(dependency)
        )
      );
    })
    .sort((a, b) => (a.round === b.round ? a.slot - b.slot : a.round - b.round));
}

export interface TournamentResult {
  winnerId: string | null;
  standings: string[];
}

export interface PayoutBreakdown {
  position: number;
  percentage: number;
  amount: number;
}

export interface Tournament {
  id: string;
  name: string;
  eventType?: TournamentEventType;
  format: TournamentFormat;
  gameFormat?: PoolGameFormat;
  status: TournamentStatus;
  seedingMethod: TournamentSeedMode;
  tableCount: number;
  isTemplate: boolean;
  players: Player[];
  matches: Match[];
  tableAssignments?: Record<string, string>;
  result?: TournamentResult | null;
  bracketGenerated: boolean;
  entryFee: number;
  greenFee: number;
  addedMoney?: number;
  deductions?: number;
  payoutPositions: number;
  payoutPercentages: number[];
  winnersRaceTo: number;
  losersRaceTo: number;
  raceShiftStartRound: number | null;
  winnersRaceToAfterShift: number;
  losersRaceToAfterShift: number;
  payouts: PayoutBreakdown[];
  location?: string;
  city?: string;
  state?: string;
  venueId?: string | null;
  venueName?: string;
  date?: string;
  tocSeasonId?: string | null;
  tocEventDate?: string;
  tocPlacements?: string[];
  createdAt: string;
  updatedAt: string;
  sync?: TournamentSync;
}

export type TournamentCreateConfig = Partial<Pick<Tournament,
  'entryFee' | 'greenFee' | 'addedMoney' | 'deductions' | 'payoutPositions' | 'payoutPercentages' |
  'isTemplate' | 'tableCount' | 'seedingMethod' | 'winnersRaceTo' | 'losersRaceTo' |
  'raceShiftStartRound' | 'winnersRaceToAfterShift' | 'losersRaceToAfterShift' |
  'location' | 'city' | 'state' | 'gameFormat' | 'venueId' | 'venueName' | 'date' | 'tocSeasonId' | 'tocEventDate'
>> & { advertisingVenueId?: string | null };

export function getTemplateAdditionalSettings(template: Tournament | undefined): TournamentCreateConfig {
  if (!template) return {};
  return {
    seedingMethod: template.seedingMethod,
    addedMoney: template.addedMoney,
    deductions: template.deductions,
    payoutPercentages: [...template.payoutPercentages]
  };
}

export interface TournamentSync {
  ownerId: string;
  revision: number;
  generation: number;
  dirty: boolean;
  deleted: boolean;
  advertisingVenueId?: string | null;
  deletionWorkflow?: 'standalone';
  conflict?: { revision: number; snapshot: Tournament | null; deleted: boolean };
}

export function assignTournamentTables(
  matches: Match[],
  tableCount: number,
  previous: Record<string, string> = {}
): Record<string, string> {
  const eligible = matches.filter((match) =>
    match.state !== 'COMPLETE' && match.state !== 'BYE' && match.entrants.length === 2 &&
    (match.sourceDependencies ?? []).every((dependency) => (match.resolvedDependencies ?? []).includes(dependency))
  ).sort((a, b) => a.round - b.round || a.slot - b.slot);
  const active = eligible.filter((match) => match.state === 'READY' || match.state === 'IN_PROGRESS');
  const ready = active.length ? active : eligible.filter((match) => match.state === 'PENDING');
  const remaining = new Set(ready.map((match) => match.id));
  const assignments: Record<string, string> = {};
  const count = Math.max(1, Math.floor(tableCount || 1));
  for (let table = 1; table <= count; table += 1) {
    const id = previous[String(table)];
    if (id && remaining.delete(id)) assignments[String(table)] = id;
  }
  for (let table = 1; table <= count; table += 1) {
    if (assignments[String(table)]) continue;
    const next = ready.find((match) => remaining.has(match.id));
    if (!next) break;
    assignments[String(table)] = next.id;
    remaining.delete(next.id);
  }
  return assignments;
}

export function calculatePrizeContributionPerPlayer(entryFee: number, greenFee: number): number {
  return Math.max(0, Number(entryFee || 0) - Number(greenFee || 0));
}

export const PAYOUT_PERCENT_STEP = 1;
const PAYOUT_PERCENT_TOTAL = 100;
const PAYOUT_PERCENT_TOTAL_UNITS = PAYOUT_PERCENT_TOTAL / PAYOUT_PERCENT_STEP;
const UNIVERSAL_PLAYER_PROFILE_STORAGE_KEY = 'tdiab_universal_player_profiles';

export interface UniversalPlayerProfile {
  id: string;
  displayName: string;
  createdAt: string;
}

export function getUniversalPlayerProfiles(): UniversalPlayerProfile[] {
  if (typeof window === 'undefined') return [];
  const raw = window.localStorage.getItem(UNIVERSAL_PLAYER_PROFILE_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as UniversalPlayerProfile[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry) => typeof entry?.id === 'string' && typeof entry?.displayName === 'string')
      .map((entry) => ({
        id: entry.id,
        displayName: entry.displayName,
        createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString()
      }));
  } catch {
    return [];
  }
}

function saveUniversalPlayerProfiles(profiles: UniversalPlayerProfile[]): UniversalPlayerProfile[] {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(UNIVERSAL_PLAYER_PROFILE_STORAGE_KEY, JSON.stringify(profiles));
  }
  return profiles;
}

export function findUniversalPlayerProfileByName(name: string): UniversalPlayerProfile | null {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return null;
  return (
    getUniversalPlayerProfiles().find((entry) => entry.displayName.trim().toLowerCase() === normalized) ?? null
  );
}

export function createUniversalPlayerProfile(displayName: string): UniversalPlayerProfile {
  const safeName = displayName.trim() || 'Player';
  const existing = findUniversalPlayerProfileByName(safeName);
  if (existing) return existing;

  const profile: UniversalPlayerProfile = {
    id: `up-${uuidv4().slice(0, 8)}`,
    displayName: safeName,
    createdAt: new Date().toISOString()
  };
  const current = getUniversalPlayerProfiles();
  saveUniversalPlayerProfiles([profile, ...current]);
  return profile;
}

function defaultPayoutWeights(positionCount: number): number[] {
  return Array.from({ length: positionCount }, (_, index) => {
    const position = index + 1;
    if (position === 1) return 0.4;
    if (position === 2) return 0.25;
    if (position === 3) return 0.15;
    if (position === 4) return 0.1;
    if (position === 5) return 0.07;
    if (position === 6) return 0.03;
    if (position === 7) return 0.02;
    if (position === 8) return 0.015;
    if (position === 9) return 0.01;
    if (position === 10) return 0.008;
    return 0.004 / Math.max(position - 10, 1);
  });
}

function unitsToPercentages(units: number[]): number[] {
  return units.map((unit) => unit * PAYOUT_PERCENT_STEP);
}

function percentagesToUnits(percentages: number[], positionCount: number): number[] {
  const normalized = Array.from({ length: positionCount }, (_, index) => {
    const raw = Number(percentages[index] ?? 0);
    const snapped = Math.round(raw / PAYOUT_PERCENT_STEP);
    return Math.max(0, Math.min(PAYOUT_PERCENT_TOTAL_UNITS, snapped));
  });

  let totalUnits = normalized.reduce((sum, unit) => sum + unit, 0);
  if (totalUnits === 0) return [];

  if (totalUnits > PAYOUT_PERCENT_TOTAL_UNITS) {
    let overflow = totalUnits - PAYOUT_PERCENT_TOTAL_UNITS;
    for (let index = normalized.length - 1; index >= 0 && overflow > 0; index -= 1) {
      const reduction = Math.min(normalized[index], overflow);
      normalized[index] -= reduction;
      overflow -= reduction;
    }
  } else if (totalUnits < PAYOUT_PERCENT_TOTAL_UNITS) {
    let deficit = PAYOUT_PERCENT_TOTAL_UNITS - totalUnits;
    for (let index = 0; index < normalized.length && deficit > 0; index += 1) {
      const room = PAYOUT_PERCENT_TOTAL_UNITS - normalized[index];
      if (room <= 0) continue;
      const increase = Math.min(room, deficit);
      normalized[index] += increase;
      deficit -= increase;
      if (index === normalized.length - 1 && deficit > 0) {
        index = -1;
      }
    }
  }

  totalUnits = normalized.reduce((sum, unit) => sum + unit, 0);
  if (totalUnits !== PAYOUT_PERCENT_TOTAL_UNITS) return [];
  return normalized;
}

export function buildDefaultPayoutPercentages(positionCount: number): number[] {
  if (!Number.isFinite(positionCount) || positionCount <= 0) return [];
  const weights = defaultPayoutWeights(positionCount);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const rawUnits = weights.map((weight) => (weight / totalWeight) * PAYOUT_PERCENT_TOTAL_UNITS);
  const units = rawUnits.map((value) => Math.max(positionCount <= PAYOUT_PERCENT_TOTAL_UNITS ? 1 : 0, Math.floor(value)));
  let usedUnits = units.reduce((sum, value) => sum + value, 0);
  while (usedUnits > PAYOUT_PERCENT_TOTAL_UNITS) {
    const largest = units.indexOf(Math.max(...units));
    units[largest] -= 1;
    usedUnits -= 1;
  }
  const orderByFraction = rawUnits
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction);

  let cursor = 0;
  while (usedUnits < PAYOUT_PERCENT_TOTAL_UNITS && orderByFraction.length > 0) {
    const target = orderByFraction[cursor % orderByFraction.length];
    units[target.index] += 1;
    usedUnits += 1;
    cursor += 1;
  }

  return unitsToPercentages(units.sort((a, b) => b - a));
}

export function normalizePayoutPercentages(percentages: number[] | null | undefined, positionCount: number): number[] {
  if (!Array.isArray(percentages)) {
    return buildDefaultPayoutPercentages(positionCount);
  }

  const units = percentagesToUnits(percentages, positionCount);
  if (units.length !== positionCount) {
    return buildDefaultPayoutPercentages(positionCount);
  }

  return unitsToPercentages(units);
}

function clampRaceValue(value: unknown, fallback = 1, max = 10): number {
  return Math.max(1, Math.min(max, Number(value ?? fallback) || fallback));
}

export function getDefaultRaceSettingsForFormat(format: TournamentFormat): {
  winnersRaceTo: number;
  losersRaceTo: number;
  winnersRaceToAfterShift: number;
  losersRaceToAfterShift: number;
  raceShiftStartRound: number | null;
} {
  if (format === 'MODIFIED_ELIMINATION') {
    return {
      winnersRaceTo: 2,
      losersRaceTo: 1,
      winnersRaceToAfterShift: 1,
      losersRaceToAfterShift: 1,
      raceShiftStartRound: 3
    };
  }

  return {
    winnersRaceTo: 1,
    losersRaceTo: 1,
    winnersRaceToAfterShift: 1,
    losersRaceToAfterShift: 1,
    raceShiftStartRound: null
  };
}

function normalizeRaceShiftStartRound(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || Number(value) <= 0) return null;
  return Math.max(1, Math.floor(Number(value)));
}

export function getModifiedEliminationRacePlan(
  tournament: Pick<
    Tournament,
    | 'format'
    | 'winnersRaceTo'
    | 'losersRaceTo'
    | 'raceShiftStartRound'
    | 'winnersRaceToAfterShift'
    | 'losersRaceToAfterShift'
  >,
  round: number
): {
  winnersRaceTo: number;
  losersRaceTo: number;
  shifted: boolean;
  shiftStartRound: number | null;
} {
  const shiftStartRound = normalizeRaceShiftStartRound(tournament.raceShiftStartRound);
  const shifted =
    tournament.format === 'MODIFIED_ELIMINATION' &&
    shiftStartRound !== null &&
    Math.max(1, Math.floor(Number(round) || 1)) >= shiftStartRound;

  return {
    winnersRaceTo: shifted ? clampRaceValue(tournament.winnersRaceToAfterShift) : clampRaceValue(tournament.winnersRaceTo, 1, tournament.format === 'MODIFIED_ELIMINATION' ? 10 : 11),
    losersRaceTo: shifted ? clampRaceValue(tournament.losersRaceToAfterShift) : clampRaceValue(tournament.losersRaceTo, 1, tournament.format === 'MODIFIED_ELIMINATION' ? 10 : 11),
    shifted,
    shiftStartRound
  };
}

function isRaceValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 11;
}

export function getMatchRaceTo(
  tournament: Parameters<typeof getModifiedEliminationRacePlan>[0],
  match: Pick<Match, 'round' | 'stage' | 'raceTo'>
): number {
  if (isRaceValue(match.raceTo)) return match.raceTo;
  const plan = getModifiedEliminationRacePlan(tournament, match.round);
  return match.stage === 'LOSERS' ? plan.losersRaceTo : plan.winnersRaceTo;
}

/** "Race to 3", or "Race 3/2" (winners/losers) when the sides differ. */
export function formatRaceSummary(tournament: { format?: string | null; winnersRaceTo?: unknown; losersRaceTo?: unknown }): string | null {
  const winners = Number(tournament.winnersRaceTo);
  const losers = Number(tournament.losersRaceTo);
  if (!isRaceValue(winners) || tournament.format === 'CHIP_TOURNAMENT') return null;
  const twoSided = tournament.format === 'DOUBLE_ELIMINATION' || tournament.format === 'MODIFIED_ELIMINATION';
  return twoSided && isRaceValue(losers) && losers !== winners ? `Race ${winners}/${losers}` : `Race to ${winners}`;
}

const VALID_TOURNAMENT_FORMATS = new Set<TournamentFormat>([
  'SINGLE_ELIMINATION',
  'DOUBLE_ELIMINATION',
  'CHIP_TOURNAMENT',
  'MODIFIED_ELIMINATION'
]);
const VALID_TOURNAMENT_STATUSES = new Set<TournamentStatus>(['DRAFT', 'READY', 'ACTIVE', 'COMPLETED']);
const VALID_SEEDING_MODES = new Set<TournamentSeedMode>(['ENTERED', 'ALPHABETICAL', 'RANDOM', 'MANUAL']);

export function normalizePlayer(player: Partial<Player> | null | undefined, fallbackSeed = 1): Player {
  const identityMode =
    player?.identityMode === 'LINKED' || player?.identityMode === 'LOCAL_ONLY' || player?.identityMode === 'UNRESOLVED'
      ? player.identityMode
      : 'UNRESOLVED';
  return {
    id: String(player?.id ?? `player-${fallbackSeed}-${Math.random().toString(36).slice(2, 8)}`),
    displayName: String(player?.displayName ?? `Player ${fallbackSeed}`),
    entryOrder: Number.isFinite(player?.entryOrder) ? Number(player?.entryOrder) : fallbackSeed,
    seed: Number.isFinite(player?.seed) ? Number(player?.seed) : fallbackSeed,
    status: (player?.status as PlayerStatus) ?? 'REGISTERED',
    wins: Number.isFinite(player?.wins) ? Number(player?.wins) : 0,
    losses: Number.isFinite(player?.losses) ? Number(player?.losses) : 0,
    eliminated: Boolean(player?.eliminated),
    identityMode,
    universalProfileId:
      typeof player?.universalProfileId === 'string' && player.universalProfileId.length > 0
        ? player.universalProfileId
        : null,
    email: typeof player?.email === 'string' ? player.email : undefined,
    accountStatus: player?.accountStatus === 'INVITED' || player?.accountStatus === 'VERIFIED' || player?.accountStatus === 'LINKED'
      ? player.accountStatus
      : undefined,
    accountUserId: typeof player?.accountUserId === 'string' ? player.accountUserId : null
  };
}

export function normalizeMatch(match: Partial<Match> | null | undefined, fallbackRound = 1, fallbackSlot = 0): Match {
  const entrants = Array.isArray(match?.entrants) ? match.entrants.filter(Boolean) : [];
  return {
    id: String(match?.id ?? `match-${fallbackRound}-${Math.random().toString(36).slice(2, 8)}`),
    round: Number.isFinite(match?.round) ? Number(match?.round) : fallbackRound,
    slot: Number.isFinite(match?.slot) ? Number(match?.slot) : fallbackSlot,
    entrants,
    winnerId: match?.winnerId ?? null,
    loserId: match?.loserId ?? null,
    state: (match?.state as MatchState) ?? (entrants.length <= 1 ? 'BYE' : 'PENDING'),
    result: match?.result ?? null,
    stage: match?.stage as MatchStage | undefined,
    winnerDestination: match?.winnerDestination ?? null,
    loserDestination: match?.loserDestination ?? null,
    sourceDependencies: Array.isArray(match?.sourceDependencies) ? match.sourceDependencies : [],
    resolvedDependencies: Array.isArray(match?.resolvedDependencies) ? match.resolvedDependencies : [],
    ...(isRaceValue(match?.raceTo) ? { raceTo: match.raceTo } : {})
  };
}

export function normalizeTournament(tournament: Partial<Tournament> | null | undefined): Tournament | null {
  if (!tournament || typeof tournament !== 'object') return null;

  const rawPlayers = Array.isArray(tournament.players) ? tournament.players : [];
  const rawMatches = Array.isArray(tournament.matches) ? tournament.matches : [];

  const normalizedMatches = rawMatches.map((m, index) => normalizeMatch(m, index + 1, index));
  const roundSlots = new Map<number, number>();
  const matchesWithSlots = normalizedMatches.map((match) => {
    if (Number.isFinite(match.slot)) return match;
    const current = roundSlots.get(match.round) ?? 0;
    roundSlots.set(match.round, current + 1);
    return { ...match, slot: current };
  });

  const format =
    typeof tournament.format === 'string' && VALID_TOURNAMENT_FORMATS.has(tournament.format as TournamentFormat)
      ? (tournament.format as TournamentFormat)
      : 'SINGLE_ELIMINATION';
  const status =
    typeof tournament.status === 'string' && VALID_TOURNAMENT_STATUSES.has(tournament.status as TournamentStatus)
      ? (tournament.status as TournamentStatus)
      : 'DRAFT';
  const seedingMethod =
    typeof tournament.seedingMethod === 'string' && VALID_SEEDING_MODES.has(tournament.seedingMethod as TournamentSeedMode)
      ? (tournament.seedingMethod as TournamentSeedMode)
      : 'ENTERED';
  const defaultRaceSettings = getDefaultRaceSettingsForFormat(format);

  return {
    id: String(tournament.id ?? `tournament-${Math.random().toString(36).slice(2, 8)}`),
    name: typeof tournament.name === 'string' && tournament.name.trim().length > 0 ? tournament.name.trim() : 'Untitled Tournament',
    eventType: tournament.eventType === 'STANDALONE_MATCH' ? 'STANDALONE_MATCH' : 'STANDARD',
    format,
    status,
    seedingMethod,
    tableCount: Number.isFinite(tournament.tableCount) ? Number(tournament.tableCount) : 0,
    isTemplate: Boolean(tournament.isTemplate),
    players: rawPlayers.map((p, index) => normalizePlayer(p, index + 1)),
    matches: matchesWithSlots,
    tableAssignments: tournament.tableAssignments && typeof tournament.tableAssignments === 'object'
      ? Object.fromEntries(Object.entries(tournament.tableAssignments).filter(([table, id]) =>
        /^[1-9]\d*$/.test(table) && typeof id === 'string'))
      : undefined,
    result: tournament.result && typeof tournament.result === 'object'
      ? {
          winnerId: typeof tournament.result.winnerId === 'string' ? tournament.result.winnerId : null,
          standings: Array.isArray(tournament.result.standings) ? tournament.result.standings.filter((id): id is string => typeof id === 'string') : []
        }
      : null,
    bracketGenerated: Boolean(tournament.bracketGenerated),
    entryFee: Number(tournament.entryFee ?? 0),
    greenFee: Number(tournament.greenFee ?? 0),
    addedMoney: Number(tournament.addedMoney ?? 0),
    deductions: Number(tournament.deductions ?? 0),
    payoutPositions: Number.isFinite(tournament.payoutPositions) ? Number(tournament.payoutPositions) : 3,
    payoutPercentages: normalizePayoutPercentages(
      Array.isArray(tournament.payoutPercentages) ? tournament.payoutPercentages : [],
      Number.isFinite(tournament.payoutPositions) ? Number(tournament.payoutPositions) : 3
    ),
    winnersRaceTo: clampRaceValue(
      tournament.winnersRaceTo ?? (format === 'MODIFIED_ELIMINATION' ? defaultRaceSettings.winnersRaceTo : 1),
      format === 'MODIFIED_ELIMINATION' ? defaultRaceSettings.winnersRaceTo : 1,
      format === 'MODIFIED_ELIMINATION' ? 10 : 11
    ),
    losersRaceTo: clampRaceValue(
      tournament.losersRaceTo ?? (format === 'MODIFIED_ELIMINATION' ? defaultRaceSettings.losersRaceTo : 1),
      format === 'MODIFIED_ELIMINATION' ? defaultRaceSettings.losersRaceTo : 1,
      format === 'MODIFIED_ELIMINATION' ? 10 : 11
    ),
    raceShiftStartRound: normalizeRaceShiftStartRound(
      tournament.raceShiftStartRound === undefined ? defaultRaceSettings.raceShiftStartRound : tournament.raceShiftStartRound
    ),
    winnersRaceToAfterShift: clampRaceValue(
      tournament.winnersRaceToAfterShift ??
        (format === 'MODIFIED_ELIMINATION' ? defaultRaceSettings.winnersRaceToAfterShift : 1),
      format === 'MODIFIED_ELIMINATION' ? defaultRaceSettings.winnersRaceToAfterShift : 1
    ),
    losersRaceToAfterShift: clampRaceValue(
      tournament.losersRaceToAfterShift ??
        (format === 'MODIFIED_ELIMINATION' ? defaultRaceSettings.losersRaceToAfterShift : 1),
      format === 'MODIFIED_ELIMINATION' ? defaultRaceSettings.losersRaceToAfterShift : 1
    ),
    payouts: Array.isArray(tournament.payouts) ? tournament.payouts : [],
    gameFormat: isPoolGameFormat(tournament.gameFormat) ? tournament.gameFormat : undefined,
    location: typeof tournament.location === 'string' && tournament.location.trim().length > 0 ? tournament.location.trim() : undefined,
    city: typeof tournament.city === 'string' && tournament.city.trim().length > 0 ? tournament.city.trim() : undefined,
    state: typeof tournament.state === 'string' && tournament.state.trim().length > 0 ? tournament.state.trim() : undefined,
    venueId: typeof tournament.venueId === 'string' && tournament.venueId.trim().length > 0 ? tournament.venueId : null,
    venueName: typeof tournament.venueName === 'string' && tournament.venueName.trim().length > 0 ? tournament.venueName.trim() : undefined,
    date: typeof tournament.date === 'string' && tournament.date ? tournament.date : undefined,
    tocSeasonId: typeof tournament.tocSeasonId === 'string' && tournament.tocSeasonId ? tournament.tocSeasonId : null,
    tocEventDate: typeof tournament.tocEventDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tournament.tocEventDate)
      ? tournament.tocEventDate : undefined,
    tocPlacements: Array.isArray(tournament.tocPlacements)
      ? tournament.tocPlacements.filter((id): id is string => typeof id === 'string')
      : [],
    createdAt: typeof tournament.createdAt === 'string' && tournament.createdAt.trim().length > 0 ? tournament.createdAt : new Date().toISOString(),
    updatedAt: typeof tournament.updatedAt === 'string' && tournament.updatedAt.trim().length > 0 ? tournament.updatedAt : new Date().toISOString(),
    sync: tournament.sync && typeof tournament.sync.ownerId === 'string' ? tournament.sync : undefined
  };
}

// In-memory database
export class TournamentDatabase {
  private tournaments = new Map<string, Tournament>();
  private lastStoredValue: string | null = null;
  private storageError: string | null = null;
  private listeners = new Set<() => void>();

  constructor(private readonly storageKey = 'tdiab_tournaments') {
    this.loadFromStorage();
  }

  private loadFromStorage() {
    if (typeof window === 'undefined') return;
    try {
      const data = localStorage.getItem(this.storageKey);
      this.lastStoredValue = data;
      if (data) {
        const tournaments: unknown = JSON.parse(data);
        if (Array.isArray(tournaments)) {
          const restored = new Map<string, Tournament>();
          tournaments.forEach((t) => {
            const normalized = normalizeTournament(t);
            if (normalized) restored.set(normalized.id, normalized);
          });
          this.tournaments = restored;
          this.storageError = null;
        } else {
          throw new Error('Stored tournament data is not a list.');
        }
      }
    } catch (error) {
      this.storageError = `Unable to read saved tournaments: ${String(error)}`;
      console.error(this.storageError);
    }
  }

  refreshFromStorage() {
    if (typeof window === 'undefined') return;
    let data: string | null;
    try {
      data = localStorage.getItem(this.storageKey);
    } catch (error) {
      this.storageError = `Unable to read saved tournaments: ${String(error)}`;
      throw new Error(this.storageError);
    }
    if (data === this.lastStoredValue && !this.storageError) return;
    try {
      const restored = new Map<string, Tournament>();
      const parsed: unknown = data ? JSON.parse(data) : [];
      if (!Array.isArray(parsed)) throw new Error('Stored tournament data is not a list.');
      parsed.forEach((entry) => {
        const normalized = normalizeTournament(entry);
        if (normalized) restored.set(normalized.id, normalized);
      });
      this.tournaments = restored;
      this.lastStoredValue = data;
      this.storageError = null;
    } catch (error) {
      this.storageError = `Unable to read saved tournaments: ${String(error)}`;
      this.lastStoredValue = data;
      throw new Error(this.storageError);
    }
  }

  private commit(nextTournaments: Map<string, Tournament>) {
    if (typeof window !== 'undefined') {
      try {
        if (this.storageError) this.refreshFromStorage();
        const currentStoredValue = localStorage.getItem(this.storageKey);
        if (currentStoredValue !== this.lastStoredValue) {
          this.refreshFromStorage();
          throw new Error('Tournament data changed in another tab. Review the latest data and retry.');
        }
        if (this.storageError) throw new Error(this.storageError);
        const serialized = JSON.stringify(Array.from(nextTournaments.values()));
        localStorage.setItem(this.storageKey, serialized);
        this.lastStoredValue = serialized;
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('Tournament data changed in another tab.')) {
          throw error;
        }
        this.storageError = `Unable to save tournament changes: ${String(error)}`;
        throw new Error(this.storageError);
      }
    }
    this.tournaments = nextTournaments;
    this.listeners.forEach((listener) => listener());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  create(
    name: string,
    format: TournamentFormat,
    config: TournamentCreateConfig = {}
  ): Tournament {
    const defaultRaceSettings = getDefaultRaceSettingsForFormat(format);
    const user = getCurrentUser();
    if (isSupabaseConfigured && !canAccessDirectorPortal(user)) {
      throw new Error('Sign in with an active director account before creating a tournament.');
    }
    const tournament: Tournament = {
      id: uuidv4(),
      name,
      eventType: 'STANDARD',
      format,
      status: 'DRAFT',
      seedingMethod: config.seedingMethod ?? 'ENTERED',
      tableCount: Number(config.tableCount ?? 0),
      isTemplate: Boolean(config.isTemplate),
      players: [],
      matches: [],
      result: null,
      bracketGenerated: false,
      entryFee: config.entryFee ?? 0,
      greenFee: config.greenFee ?? 0,
      addedMoney: config.addedMoney ?? 0,
      deductions: config.deductions ?? 0,
      payoutPositions: config.payoutPositions ?? 3,
      payoutPercentages: normalizePayoutPercentages(config.payoutPercentages, config.payoutPositions ?? 3),
      winnersRaceTo: clampRaceValue(config.winnersRaceTo ?? defaultRaceSettings.winnersRaceTo, defaultRaceSettings.winnersRaceTo, format === 'MODIFIED_ELIMINATION' ? 10 : 11),
      losersRaceTo: clampRaceValue(config.losersRaceTo ?? defaultRaceSettings.losersRaceTo, defaultRaceSettings.losersRaceTo, format === 'MODIFIED_ELIMINATION' ? 10 : 11),
      raceShiftStartRound:
        format === 'MODIFIED_ELIMINATION'
          ? normalizeRaceShiftStartRound(config.raceShiftStartRound === undefined ? defaultRaceSettings.raceShiftStartRound : config.raceShiftStartRound)
          : null,
      winnersRaceToAfterShift:
        format === 'MODIFIED_ELIMINATION'
          ? clampRaceValue(
              config.winnersRaceToAfterShift ?? defaultRaceSettings.winnersRaceToAfterShift,
              defaultRaceSettings.winnersRaceToAfterShift
            )
          : 1,
      losersRaceToAfterShift:
        format === 'MODIFIED_ELIMINATION'
          ? clampRaceValue(
              config.losersRaceToAfterShift ?? defaultRaceSettings.losersRaceToAfterShift,
              defaultRaceSettings.losersRaceToAfterShift
            )
          : 1,
      payouts: [],
      tocSeasonId: config.tocSeasonId ?? null,
      tocEventDate: config.tocEventDate,
      tocPlacements: [],
      gameFormat: isPoolGameFormat(config.gameFormat) ? config.gameFormat : undefined,
      location: typeof config.location === 'string' && config.location.trim().length > 0 ? config.location.trim() : undefined,
      city: typeof config.city === 'string' && config.city.trim().length > 0 ? config.city.trim() : undefined,
      state: typeof config.state === 'string' && config.state.trim().length > 0 ? config.state.trim() : undefined,
      venueId: typeof config.venueId === 'string' && config.venueId.trim().length > 0 ? config.venueId : null,
      venueName: typeof config.venueName === 'string' && config.venueName.trim().length > 0 ? config.venueName.trim() : undefined,
      date: typeof config.date === 'string' && config.date ? config.date : new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sync: isSupabaseConfigured && canAccessDirectorPortal(user)
        ? { ownerId: user.id, revision: 0, generation: 1, dirty: true, deleted: false,
          advertisingVenueId: config.advertisingVenueId }
        : undefined
    };

    const calculated = TournamentEngine.calculatePayouts(tournament);
    tournament.payouts = calculated.payouts;
    const nextTournaments = new Map(this.tournaments);
    nextTournaments.set(tournament.id, tournament);
    this.commit(nextTournaments);
    return tournament;
  }

  getAll(): Tournament[] {
    try {
      this.refreshFromStorage();
    } catch (error) {
      console.error('Unable to refresh saved tournaments:', error);
    }
    return Array.from(this.tournaments.values())
      .map((t) => normalizeTournament(t))
      .filter((t): t is Tournament => Boolean(t))
      .filter((t) => !t.sync || (t.sync.ownerId === getCurrentUser().id && !t.sync.deleted))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  getById(id: string): Tournament | undefined {
    this.refreshFromStorage();
    const tournament = this.tournaments.get(id);
    if (tournament?.sync && (tournament.sync.ownerId !== getCurrentUser().id || tournament.sync.deleted)) return undefined;
    return tournament ? normalizeTournament(tournament) ?? undefined : undefined;
  }

  update(tournament: Tournament): Tournament {
    const normalized = normalizeTournament(tournament) ?? tournament;
    const existing = this.tournaments.get(normalized.id);
    if (existing?.sync) {
      if (existing.sync.ownerId !== getCurrentUser().id || existing.sync.deleted) {
        throw new Error('Tournament is not available to this account.');
      }
      normalized.sync = { ...existing.sync, dirty: true, generation: existing.sync.generation + 1 };
    } else {
      normalized.sync = undefined;
    }
    normalized.updatedAt = new Date().toISOString();
    const nextTournaments = new Map(this.tournaments);
    nextTournaments.set(normalized.id, normalized);
    this.commit(nextTournaments);
    return normalized;
  }

  delete(id: string): void {
    this.refreshFromStorage();
    const nextTournaments = new Map(this.tournaments);
    const existing = nextTournaments.get(id);
    if (existing?.sync) {
      if (existing.sync.ownerId !== getCurrentUser().id) throw new Error('Tournament is not available to this account.');
      nextTournaments.set(id, { ...existing, sync: {
        ...existing.sync, dirty: true, deleted: true, generation: existing.sync.generation + 1,
        ...(existing.eventType === 'STANDALONE_MATCH' ? { deletionWorkflow: 'standalone' as const } : {})
      } });
    } else {
      nextTournaments.delete(id);
    }
    this.commit(nextTournaments);
  }

  getSyncRecords(ownerId: string): Tournament[] {
    this.refreshFromStorage();
    return Array.from(this.tournaments.values()).filter((t) => t.sync?.ownerId === ownerId);
  }

  setSyncRecord(ownerId: string, tournament: Tournament | null, id: string): void {
    if (getCurrentUser().id !== ownerId) throw new Error('The signed-in account changed during synchronization.');
    this.refreshFromStorage();
    const existing = this.tournaments.get(id);
    if (existing && existing.sync?.ownerId !== ownerId) {
      throw new Error('A local tournament with the same ID belongs to another account or predates synchronization.');
    }
    const next = new Map(this.tournaments);
    if (tournament) next.set(id, tournament);
    else next.delete(id);
    this.commit(next);
  }

  getStorageError(): string | null {
    return this.storageError;
  }
}

export const db = new TournamentDatabase();

// Tournament Engine
export class TournamentEngine {
  private static lateEntryDescendants(tournament: Tournament, source: Match): Set<string> {
    const affected = new Set([source.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const match of tournament.matches) {
        if (affected.has(match.id)) continue;
        const dependent = tournament.format === 'DOUBLE_ELIMINATION'
          ? (match.sourceDependencies ?? []).some((dependency) => affected.has(dependency.substring(0, dependency.lastIndexOf(':'))))
          : tournament.matches.some((parent) => affected.has(parent.id) &&
            match.round === parent.round + 1 && match.slot === Math.floor(parent.slot / 2));
        if (dependent) { affected.add(match.id); changed = true; }
      }
    }
    return affected;
  }

  static eligibleLateEntryByes(tournament: Tournament): Match[] {
    if (!tournament.bracketGenerated || !['READY', 'ACTIVE'].includes(tournament.status)) return [];
    if (tournament.format === 'DOUBLE_ELIMINATION' &&
      !tournament.matches.some((match) => (match.sourceDependencies ?? []).length > 0)) return [];
    return tournament.matches.filter((match) => {
      if (match.round !== 1 || match.state !== 'BYE' || match.entrants.length !== 1 ||
        (tournament.format === 'DOUBLE_ELIMINATION' && match.stage !== 'WINNERS')) return false;
      const affected = this.lateEntryDescendants(tournament, match);
      return !tournament.matches.some((candidate) => candidate.id !== match.id && affected.has(candidate.id) &&
        (candidate.state === 'IN_PROGRESS' || candidate.state === 'COMPLETE'));
    }).sort((a, b) => a.slot - b.slot);
  }

  static addLatePlayer(tournament: Tournament, playerName: string, byeId: string): Tournament {
    const bye = this.eligibleLateEntryByes(tournament).find((match) => match.id === byeId);
    if (!bye) throw new Error('This BYE is no longer available for a late entrant.');
    const name = playerName.trim();
    if (!name) throw new Error('Enter a player name.');
    if (hasRosterName(tournament.players.map((player) => player.displayName), name)) {
      throw new Error('A player with this name is already on the roster. Add a last name or use a number.');
    }
    const player: Player = {
      id: uuidv4(), displayName: name, entryOrder: tournament.players.length + 1,
      seed: tournament.players.length + 1, status: 'REGISTERED', wins: 0, losses: 0,
      eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null
    };
    const affected = this.lateEntryDescendants(tournament, bye);
    let matches: Match[] = tournament.matches.map((match) => {
      if (match.id === bye.id) return { ...match, entrants: [...match.entrants, player.id], state: 'PENDING', winnerId: null, loserId: null, result: null };
      if (!affected.has(match.id)) return match;
      return { ...match, entrants: [], state: 'PENDING', winnerId: null, loserId: null, result: null, resolvedDependencies: [], raceTo: undefined };
    });
    if (tournament.format === 'DOUBLE_ELIMINATION') {
      for (const source of matches.filter((match) => !affected.has(match.id) && (match.state === 'COMPLETE' || match.state === 'BYE'))) {
        if (source.winnerDestination && affected.has(source.winnerDestination)) {
          matches = this.deliverDoubleEliminationEntrant(matches, source.winnerDestination, `${source.id}:W`, source.winnerId);
        }
        if (source.loserDestination && affected.has(source.loserDestination)) {
          matches = this.deliverDoubleEliminationEntrant(matches, source.loserDestination, `${source.id}:L`, source.loserId);
        }
      }
      matches = this.resolveDoubleEliminationByes(matches);
      if (tournament.status === 'ACTIVE') matches = this.scheduleDoubleEliminationMatches(matches, tournament.tableCount, tournament.tableAssignments);
    } else {
      for (const match of matches.filter((entry) => affected.has(entry.id) && entry.round > 1).sort((a, b) => a.round - b.round || a.slot - b.slot)) {
        const feeders = matches.filter((entry) => entry.round === match.round - 1 && Math.floor(entry.slot / 2) === match.slot);
        const entrants = feeders.map((entry) => this.getMatchWinner(entry)).filter((id): id is string => Boolean(id));
        const isBye = feeders.length === 1 && entrants.length === 1;
        matches = matches.map((entry) => entry.id === match.id ? {
          ...entry, entrants, state: isBye ? 'BYE' : 'PENDING', winnerId: isBye ? entrants[0] : null
        } : entry);
      }
      if (tournament.status === 'ACTIVE') {
        const inProgress = matches.filter((match) => match.state === 'IN_PROGRESS').length;
        const available = Math.max(0, Math.max(1, tournament.tableCount) - inProgress);
        const candidates = matches.filter((match) => match.state !== 'IN_PROGRESS' && match.state !== 'COMPLETE' &&
          match.state !== 'BYE' && match.entrants.length === 2);
        const assigned = new Set(Object.values(tournament.tableAssignments ?? {}));
        const ready = new Set([...candidates.filter((match) => assigned.has(match.id)),
          ...candidates.filter((match) => !assigned.has(match.id))].slice(0, available).map((match) => match.id));
        matches = matches.map((match) => candidates.includes(match) ? { ...match, state: ready.has(match.id) ? 'READY' : 'PENDING' } : match);
      }
    }
    const updated = { ...tournament, players: [...tournament.players, player], matches,
      tableAssignments: assignTournamentTables(matches, tournament.tableCount, tournament.tableAssignments) };
    const payout = this.calculatePayouts(updated);
    if (payout.calculation && !payout.calculation.ok) {
      throw new Error(`Cannot add late entrant: ${payout.calculation.error} Adjust the payout settings first.`);
    }
    return db.update({ ...updated, payouts: payout.payouts });
  }

  static addPlayer(tournament: Tournament, playerName: string): Tournament {
    if (tournament.bracketGenerated) {
      throw new Error('Cannot add players after bracket is generated');
    }
    const name = playerName.trim();
    if (!name) throw new Error('Enter a player name.');
    if (hasRosterName(tournament.players.map((player) => player.displayName), name)) {
      throw new Error('A player with this name is already on the roster. Add a last name or use a number.');
    }

    const player: Player = {
      id: uuidv4(),
      displayName: name,
      entryOrder: tournament.players.length + 1,
      seed: tournament.players.length + 1,
      status: 'REGISTERED',
      wins: 0,
      losses: 0,
      eliminated: false,
      identityMode: 'UNRESOLVED',
      universalProfileId: null
    };

    const updated = {
      ...tournament,
      players: [...tournament.players, player]
    };
    const calculated = this.calculatePayouts(updated);
    return db.update({
      ...updated,
      payouts: calculated.payouts
    });
  }

  static removePlayer(tournament: Tournament, playerId: string): Tournament {
    if (tournament.bracketGenerated) {
      throw new Error('Cannot remove players after bracket is generated');
    }

    const remainingPlayers = tournament.players
      .filter((p) => p.id !== playerId)
      .sort((a, b) => a.entryOrder - b.entryOrder)
      .map((player, index) => ({ ...player, seed: index + 1 }));

    const updated = {
      ...tournament,
      players: remainingPlayers
    };
    const calculated = this.calculatePayouts(updated);
    return db.update({
      ...updated,
      payouts: calculated.payouts
    });
  }

  static reorderPlayers(
    tournament: Tournament,
    orderedPlayerIds: string[],
    seedingMethod: TournamentSeedMode = tournament.seedingMethod
  ): Tournament {
    if (tournament.bracketGenerated) {
      throw new Error('Cannot reorder players after bracket is generated');
    }

    const playerMap = new Map(tournament.players.map((player) => [player.id, player]));
    const uniqueIds = Array.from(new Set(orderedPlayerIds)).filter((id) => playerMap.has(id));
    const missingIds = tournament.players.map((p) => p.id).filter((id) => !uniqueIds.includes(id));
    const finalOrder = [...uniqueIds, ...missingIds];

    const reorderedPlayers = finalOrder
      .map((id) => playerMap.get(id))
      .filter((player): player is Player => Boolean(player))
      .map((player, index) => ({
        ...player,
        seed: index + 1
      }));

    return db.update({
      ...tournament,
      seedingMethod,
      players: reorderedPlayers
    });
  }

  static generateBracket(tournament: Tournament): Tournament {
    return db.update(this.prepareBracket(tournament));
  }

  static prepareBracket(tournament: Tournament): Tournament {
    if (tournament.eventType === 'STANDALONE_MATCH' && (
      tournament.format !== 'SINGLE_ELIMINATION' ||
      tournament.players.length !== 2 ||
      !tournament.players[0].id ||
      !tournament.players[1].id ||
      tournament.players[0].id === tournament.players[1].id ||
      tournament.tableCount !== 1 ||
      tournament.isTemplate ||
      tournament.status !== 'DRAFT' ||
      tournament.matches.length !== 0
    )) {
      throw new Error('A standalone bracket requires a new single-elimination event with two distinct players and one table.');
    }
    if (tournament.players.length < 2) {
      throw new Error('At least 2 players required');
    }

    if (tournament.bracketGenerated) {
      throw new Error('Bracket already generated');
    }

    const matches =
      tournament.format === 'DOUBLE_ELIMINATION'
        ? this.buildDoubleEliminationBracket(tournament.players)
        : this.buildSingleEliminationBracket(tournament.players);
    const updated: Tournament = {
      ...tournament,
      matches,
      result: null,
      bracketGenerated: true,
      status: 'READY',
      ...(tournament.eventType === 'STANDALONE_MATCH'
        ? { tableAssignments: assignTournamentTables(matches, 1) }
        : {})
    };
    const calculated = this.calculatePayouts(updated);

    return {
      ...updated,
      payouts: calculated.payouts
    };
  }

  static startTournament(tournament: Tournament): Tournament {
    if (tournament.eventType === 'STANDALONE_MATCH') {
      throw new Error('Standalone matches must be started using match controls.');
    }
    if (!tournament.bracketGenerated) {
      throw new Error('Generate bracket first');
    }

    const refreshedMatches = (tournament.format === 'DOUBLE_ELIMINATION' && tournament.matches.some((match) => match.stage)
      ? this.scheduleDoubleEliminationMatches(tournament.matches, tournament.tableCount, tournament.tableAssignments)
      : this.refreshFutureMatches(tournament.matches.map((match) => ({
      ...match,
      entrants: Array.isArray(match.entrants) ? [...match.entrants.filter(Boolean)] : []
    })), tournament.tableCount, tournament.tableAssignments));
    const withPayouts = TournamentEngine.calculatePayouts(tournament);
    return db.update({
      ...tournament,
      matches: refreshedMatches,
      tableAssignments: assignTournamentTables(refreshedMatches, tournament.tableCount, tournament.tableAssignments),
      payouts: withPayouts.payouts,
      status: 'ACTIVE'
    });
  }

  static calculatePayouts(tournament: Tournament): { totalPool: number; payouts: PayoutBreakdown[]; calculation: PayoutResult | null } {
    const playerCount = Math.max(tournament.players.length, 0);
    const toCents = (amount: number): number | null => {
      const cents = Math.round(amount * 100);
      return Number.isSafeInteger(cents) && cents >= 0 && Math.abs(amount * 100 - cents) < 0.000001 ? cents : null;
    };
    const entryCents = toCents(tournament.entryFee);
    const greenCents = toCents(tournament.greenFee);
    const addedCents = toCents(tournament.addedMoney ?? 0);
    const deductionCents = toCents(tournament.deductions ?? 0);
    if (entryCents === null || greenCents === null || addedCents === null || deductionCents === null ||
        greenCents > entryCents) {
      return { totalPool: 0, payouts: [], calculation: { ok: false, error: 'Amounts must be non-negative whole cents, and the green fee cannot exceed the entry fee.' } };
    }
    const poolCents = (entryCents - greenCents) * playerCount + addedCents - deductionCents;
    if (!Number.isSafeInteger(poolCents) || poolCents < 0) {
      return { totalPool: 0, payouts: [], calculation: { ok: false, error: 'Deductions exceed the available prize pool.' } };
    }
    const totalPool = poolCents / 100;

    if (playerCount === 0) {
      return { totalPool, payouts: [], calculation: null };
    }
    if (!Number.isInteger(tournament.payoutPositions) || tournament.payoutPositions < 1 || tournament.payoutPositions > playerCount) {
      return { totalPool, payouts: [], calculation: { ok: false, error: 'Paid positions cannot exceed registered participants.' } };
    }

    const payoutPercentages = normalizePayoutPercentages(
      tournament.payoutPercentages,
      Math.max(1, tournament.payoutPositions)
    );

    const sizes = tournament.format === 'DOUBLE_ELIMINATION'
      ? doubleEliminationPlacementGroups(playerCount)
      : singleEliminationPlacementGroups(playerCount);
    const groups: { recipients: number; allocation: number }[] = [];
    let position = 0;
    for (const size of sizes) {
      if (position >= tournament.payoutPositions) break;
      if (position + size > tournament.payoutPositions) {
        return { totalPool, payouts: [], calculation: { ok: false, error: `The payout cutoff splits the tied ${position + 1}–${position + size} placement group. Select a cutoff covering the whole group.` } };
      }
      const allocation = payoutPercentages.slice(position, position + size).reduce((sum, value) => sum + Math.round(value * 100), 0);
      groups.push({ recipients: size, allocation });
      position += size;
    }
    const calculation = calculatePayoutGroups(poolCents, groups);
    if (!calculation.ok) return { totalPool, payouts: [], calculation };
    const payouts = calculation.groups.flatMap((group) =>
      Array.from({ length: group.recipients }, (_, index) => ({
        position: group.firstPosition + index,
        percentage: poolCents ? group.individualCents / poolCents : 0,
        amount: group.individualCents / 100
      }))
    );
    return { totalPool, payouts, calculation };
  }

  /** Changes race targets for unstarted matches; started and completed matches keep theirs. */
  static applyRaceSettings(tournament: Tournament, winnersRaceTo: number, losersRaceTo: number): Tournament {
    if (tournament.format !== 'SINGLE_ELIMINATION' && tournament.format !== 'DOUBLE_ELIMINATION') {
      throw new Error('Race settings can only be changed for single and double elimination.');
    }
    if (tournament.eventType === 'STANDALONE_MATCH' || tournament.status === 'COMPLETED') {
      throw new Error('Race settings cannot be changed for this event.');
    }
    const losers = tournament.format === 'DOUBLE_ELIMINATION' ? losersRaceTo : winnersRaceTo;
    if (!isRaceValue(winnersRaceTo) || !isRaceValue(losers)) {
      throw new Error('Race settings must be whole numbers from 1 to 11.');
    }
    const onTable = new Set(tournament.status === 'ACTIVE'
      ? Object.values(assignTournamentTables(tournament.matches, tournament.tableCount, tournament.tableAssignments))
      : []);
    const matches = tournament.matches.map((match) => {
      const started = match.state === 'COMPLETE' || match.state === 'IN_PROGRESS' ||
        (tournament.status === 'ACTIVE' && match.state === 'READY') ||
        (match.state !== 'BYE' && onTable.has(match.id));
      return started ? { ...match, raceTo: getMatchRaceTo(tournament, match) } : { ...match, raceTo: undefined };
    });
    return { ...tournament, matches, winnersRaceTo, losersRaceTo: losers };
  }

  static updateRaceSettings(tournament: Tournament, winnersRaceTo: number, losersRaceTo: number): Tournament {
    return db.update(this.applyRaceSettings(tournament, winnersRaceTo, losersRaceTo));
  }

  static completeMatch(tournament: Tournament, matchId: string, winnerId: string, score: string = ''): Tournament {
    if (tournament.eventType === 'STANDALONE_MATCH') {
      throw new Error('Standalone matches must be completed using match controls.');
    }
    if (tournament.format === 'DOUBLE_ELIMINATION' && tournament.matches.some((match) => match.stage)) {
      return this.completeDoubleEliminationMatch(tournament, matchId, winnerId, score);
    }
    const match = tournament.matches.find((m) => m.id === matchId);
    if (!match) throw new Error('Match not found');

    if (!winnerId || !Array.isArray(match.entrants) || !match.entrants.includes(winnerId)) {
      throw new Error('Invalid match winner');
    }

    const winner = tournament.players.find((p) => p.id === winnerId);
    if (!winner) throw new Error('Winner not found');

    if (match.state === 'COMPLETE') {
      return tournament;
    }

    const loser = match.entrants.find((id) => id !== winnerId) ?? null;

    const updatedMatches = tournament.matches.map((m) =>
      m.id === matchId
        ? {
            ...m,
            entrants: Array.isArray(m.entrants) ? [...m.entrants] : [],
            state: 'COMPLETE' as const,
            winnerId,
            loserId: loser,
            result: { winnerId, loserId: loser, score }
          }
        : {
            ...m,
            entrants: Array.isArray(m.entrants) ? [...m.entrants.filter(Boolean)] : []
          }
    );

    const updatedPlayers = tournament.players.map((p) => {
      if (p.id === winnerId) {
        return { ...p, wins: p.wins + 1, status: 'ACTIVE' as const, eliminated: false };
      }
      if (p.id === loser) {
        return { ...p, losses: p.losses + 1, eliminated: true, status: 'ELIMINATED' as const };
      }
      return p;
    });

    const previousAssignments = assignTournamentTables(tournament.matches, tournament.tableCount, tournament.tableAssignments);
    const nextMatches = this.refreshFutureMatches(updatedMatches, tournament.tableCount, previousAssignments);
    let finalStatus = tournament.status === 'READY' ? 'ACTIVE' : tournament.status;

    const maxRound = Math.max(...nextMatches.map((m) => m.round));
    const finalMatch = nextMatches.find((m) => m.round === maxRound && m.slot === 0);
    const championId = finalMatch ? this.getMatchWinner(finalMatch) : null;
    if (championId && (finalMatch?.state === 'COMPLETE' || finalMatch?.state === 'BYE')) {
      finalStatus = 'COMPLETED';
    }

    const activePlayers = updatedPlayers.filter((p) => !p.eliminated);
    if (activePlayers.length <= 1 && finalStatus !== 'COMPLETED') {
      finalStatus = 'COMPLETED';
    }

    const finalTournament = {
      ...tournament,
      matches: nextMatches,
      tableAssignments: assignTournamentTables(nextMatches, tournament.tableCount, previousAssignments),
      players: updatedPlayers,
      status: finalStatus
    };
    const calculated = this.calculatePayouts(finalTournament);

    return db.update({
      ...finalTournament,
      payouts: calculated.payouts
    });
  }

  private static completeDoubleEliminationMatch(
    tournament: Tournament,
    matchId: string,
    winnerId: string,
    score: string
  ): Tournament {
    const match = tournament.matches.find((candidate) => candidate.id === matchId);
    if (!match) throw new Error('Match not found');
    if (match.state === 'COMPLETE') {
      if (match.winnerId === winnerId) return tournament;
      throw new Error('A completed match result cannot be replaced.');
    }
    const entrants = match.entrants.filter(Boolean);
    const dependencies = match.sourceDependencies ?? [];
    const resolvedDependencies = match.resolvedDependencies ?? [];
    if (
      match.state === 'BYE' ||
      entrants.length !== 2 ||
      new Set(entrants).size !== 2 ||
      !entrants.includes(winnerId) ||
      dependencies.some((dependency) => !resolvedDependencies.includes(dependency))
    ) {
      throw new Error('Only a resolved match with two different players can be scored.');
    }

    const loserId = entrants.find((entrantId) => entrantId !== winnerId);
    if (!loserId) throw new Error('Match loser could not be determined.');
    const winner = tournament.players.find((player) => player.id === winnerId);
    const loser = tournament.players.find((player) => player.id === loserId);
    if (!winner || !loser || winner.losses >= 2 || loser.losses >= 2) {
      throw new Error('An eliminated or unknown player cannot compete.');
    }

    const completedMatch: Match = {
      completedAtMs: Date.now(),
      ...match,
      state: 'COMPLETE',
      winnerId,
      loserId,
      result: { winnerId, loserId, score }
    };
    let matches = tournament.matches.map((candidate) => (candidate.id === matchId ? completedMatch : candidate));
    matches = this.routeDoubleEliminationOutcome(matches, completedMatch, winnerId, loserId);
    const players = tournament.players.map((player) => {
      if (player.id === winnerId) return { ...player, wins: player.wins + 1, status: 'ACTIVE' as const, eliminated: false };
      if (player.id === loserId) {
        const losses = player.losses + 1;
        return { ...player, losses, eliminated: losses >= 2, status: losses >= 2 ? 'ELIMINATED' as const : 'ACTIVE' as const };
      }
      return player;
    });
    matches = this.resolveDoubleEliminationByes(matches);

    let status: TournamentStatus = 'ACTIVE';
    if (match.stage === 'FINAL') {
      const winnerLosses = players.find((player) => player.id === winnerId)?.losses ?? 0;
      const loserLosses = players.find((player) => player.id === loserId)?.losses ?? 0;
      if (winnerLosses === 1 && loserLosses === 1) {
        matches = matches.filter((candidate) => candidate.id !== 'final-reset');
        matches.push({
          id: 'final-reset',
          round: match.round + 1,
          slot: 0,
          entrants: [winnerId, loserId],
          winnerId: null,
          loserId: null,
          state: 'READY',
          result: null,
          stage: 'RESET_FINAL',
          sourceDependencies: [],
          resolvedDependencies: []
        });
      } else {
        status = 'COMPLETED';
      }
    } else if (match.stage === 'RESET_FINAL') {
      status = 'COMPLETED';
    }
    const previousAssignments = assignTournamentTables(tournament.matches, tournament.tableCount, tournament.tableAssignments);
    if (tournament.tableCount > 0) {
      matches = this.scheduleDoubleEliminationMatches(matches, tournament.tableCount, previousAssignments);
    }

    const finalTournament: Tournament = {
      ...tournament,
      matches,
      tableAssignments: assignTournamentTables(matches, tournament.tableCount, previousAssignments),
      players,
      status,
      result:
        status === 'COMPLETED'
          ? {
              winnerId,
              standings: [
                winnerId,
                ...players
                  .filter((player) => player.id !== winnerId)
                  .sort((a, b) => b.wins - a.wins || b.losses - a.losses || a.seed - b.seed || a.id.localeCompare(b.id))
                  .map((player) => player.id)
              ]
            }
          : null
    };
    if (status === 'COMPLETED') {
      finalTournament.players = players.map((player) =>
        player.id === winnerId ? { ...player, status: 'COMPLETE', eliminated: false } : player
      );
    }
    return db.update({
      ...finalTournament,
      payouts: this.calculatePayouts(finalTournament).payouts
    });
  }

  private static buildDoubleEliminationBracket(players: Player[]): Match[] {
    const sortedPlayers = [...players].sort((a, b) => a.seed - b.seed || a.id.localeCompare(b.id));
    const bracketSize = this.nextPowerOfTwo(sortedPlayers.length);
    const winnersRoundCount = Math.log2(bracketSize);
    const grandFinalId = 'final-grand';
    const slots: Array<string | null> = [
      ...sortedPlayers.map((player) => player.id),
      ...Array.from({ length: bracketSize - sortedPlayers.length }, () => null)
    ];
    const matches: Match[] = [];

    for (let round = 1; round <= winnersRoundCount; round += 1) {
      const matchCount = bracketSize / 2 ** round;
      for (let slot = 0; slot < matchCount; slot += 1) {
        const entrants =
          round === 1
            ? [slots[slot], slots[bracketSize - slot - 1]].filter((id): id is string => Boolean(id))
            : [];
        const byeWinner = round === 1 && entrants.length === 1 ? entrants[0] : null;
        matches.push({
          id: `wb-r${round}-${slot + 1}`,
          round,
          slot,
          entrants,
          winnerId: byeWinner,
          loserId: null,
          state: byeWinner ? 'BYE' : round === 1 ? 'READY' : 'PENDING',
          result: byeWinner ? { winnerId: byeWinner, loserId: null, score: 'BYE' } : null,
          stage: 'WINNERS',
          winnerDestination: round < winnersRoundCount ? `wb-r${round + 1}-${Math.floor(slot / 2) + 1}` : grandFinalId,
          loserDestination:
            winnersRoundCount === 1
              ? grandFinalId
              : this.doubleEliminationLosersDestination(round, slot + 1, winnersRoundCount)
        });
      }
    }

    const losersStageCount = Math.max(0, (winnersRoundCount - 1) * 2);
    for (let stage = 1; stage <= losersStageCount; stage += 1) {
      const count = bracketSize / 2 ** (Math.floor((stage + 1) / 2) + 1);
      for (let position = 1; position <= count; position += 1) {
        matches.push({
          id: `lb-s${stage}-${position}`,
          round: stage,
          slot: position - 1,
          entrants: [],
          winnerId: null,
          loserId: null,
          state: 'PENDING',
          result: null,
          stage: 'LOSERS',
          winnerDestination:
            stage === losersStageCount
              ? grandFinalId
              : `lb-s${stage + 1}-${stage % 2 === 1 ? position : Math.floor((position + 1) / 2)}`,
          loserDestination: null
        });
      }
    }
    matches.push({
      id: grandFinalId,
      round: winnersRoundCount + 1,
      slot: 0,
      entrants: [],
      winnerId: null,
      loserId: null,
      state: 'PENDING',
      result: null,
      stage: 'FINAL',
      winnerDestination: null,
      loserDestination: null
    });

    const dependencies = new Map(matches.map((match) => [match.id, [] as string[]]));
    matches.forEach((source) => {
      if (source.winnerDestination) dependencies.get(source.winnerDestination)?.push(`${source.id}:W`);
      if (source.loserDestination) dependencies.get(source.loserDestination)?.push(`${source.id}:L`);
    });
    const configured = matches.map((match) => ({
      ...match,
      sourceDependencies: dependencies.get(match.id) ?? [],
      resolvedDependencies: []
    }));
    return this.resolveDoubleEliminationByes(configured);
  }

  private static doubleEliminationLosersDestination(round: number, position: number, winnersRoundCount: number): string {
    if (round === 1) return `lb-s1-${Math.floor((position + 1) / 2)}`;
    if (round < winnersRoundCount) return `lb-s${2 * round - 2}-${position}`;
    return `lb-s${(winnersRoundCount - 1) * 2}-1`;
  }

  private static routeDoubleEliminationOutcome(
    matches: Match[],
    source: Match,
    winnerId: string | null,
    loserId: string | null
  ): Match[] {
    return this.deliverDoubleEliminationEntrant(
      this.deliverDoubleEliminationEntrant(matches, source.winnerDestination ?? null, `${source.id}:W`, winnerId),
      source.loserDestination ?? null,
      `${source.id}:L`,
      loserId
    );
  }

  private static deliverDoubleEliminationEntrant(
    matches: Match[],
    destinationId: string | null,
    dependency: string,
    entrantId: string | null
  ): Match[] {
    if (!destinationId) return matches;
    return matches.map((match) => {
      if (match.id !== destinationId) return match;
      const resolvedDependencies = Array.from(new Set([...(match.resolvedDependencies ?? []), dependency]));
      const entrants = entrantId ? Array.from(new Set([...match.entrants, entrantId])) : match.entrants;
      return {
        ...match,
        entrants,
        resolvedDependencies,
        state:
          match.state === 'COMPLETE' || match.state === 'BYE'
            ? match.state
            : entrants.length === 2 && (match.sourceDependencies ?? []).every((source) => resolvedDependencies.includes(source))
              ? 'READY'
              : 'PENDING'
      };
    });
  }

  private static resolveDoubleEliminationByes(initialMatches: Match[]): Match[] {
    let matches = initialMatches;
    let changed: boolean;
    do {
      changed = false;
      matches.slice().forEach((source) => {
        if (source.state !== 'BYE') return;
        const winnerOutput = `${source.id}:W`;
        const loserOutput = `${source.id}:L`;
        const winnerRouted =
          !source.winnerDestination ||
          matches.some((candidate) => (candidate.resolvedDependencies ?? []).includes(winnerOutput));
        const loserRouted =
          !source.loserDestination ||
          matches.some((candidate) => (candidate.resolvedDependencies ?? []).includes(loserOutput));
        if (!winnerRouted || !loserRouted) {
          matches = this.routeDoubleEliminationOutcome(matches, source, source.winnerId, null);
          changed = true;
        }
      });
      matches.slice().forEach((match) => {
        if (
          match.state !== 'PENDING' ||
          (match.sourceDependencies ?? []).length === 0 ||
          (match.sourceDependencies ?? []).some((dependency) => !(match.resolvedDependencies ?? []).includes(dependency))
        ) {
          return;
        }
        const entrants = Array.from(new Set(match.entrants));
        const resolved: Match = entrants.length === 0
          ? { ...match, entrants, winnerId: null, loserId: null, state: 'BYE', result: null }
          : entrants.length === 1
            ? {
                ...match,
                entrants,
                winnerId: entrants[0],
                loserId: null,
                state: 'BYE',
                result: { winnerId: entrants[0], loserId: null, score: 'BYE' }
              }
            : entrants.length === 2
              ? { ...match, entrants, state: 'READY' }
              : match;
        if (resolved !== match) {
          matches = matches.map((candidate) => (candidate.id === match.id ? resolved : candidate));
          changed = true;
        }
      });
    } while (changed);
    return matches;
  }

  private static scheduleDoubleEliminationMatches(
    matches: Match[], tableCount: number, assignments: Record<string, string> = {}
  ): Match[] {
    const tableLimit = Math.max(1, Math.floor(tableCount));
    const openSlots = Math.max(0, tableLimit - matches.filter((match) => match.state === 'IN_PROGRESS').length);
    const assigned = new Set(Object.values(assignments));
    // Count actual games only. A bye leaves a player waiting for their debut.
    const played = new Map<string, number>();
    const lastFinish = new Map<string, number>();
    for (const match of matches) {
      if (match.state !== 'COMPLETE' || match.entrants.length !== 2) continue;
      for (const id of match.entrants) {
        played.set(id, (played.get(id) ?? 0) + 1);
        lastFinish.set(id, Math.max(lastFinish.get(id) ?? 0, match.completedAtMs ?? 0));
      }
    }
    // The queue supplies dependency checks and stable round/slot tie breaks.
    const candidates = getTournamentMatchQueue(matches)
      .filter(match => match.state !== 'IN_PROGRESS')
      .map(match => {
        const counts = match.entrants.map(id => played.get(id) ?? 0);
        const finishes = match.entrants.map(id => lastFinish.get(id) ?? 0);
        return {
          match,
          debuts: counts.filter(count => count === 0).length,
          least: Math.min(...counts),
          most: Math.max(...counts),
          recent: Math.max(...finishes),
          oldest: Math.min(...finishes)
        };
      })
      .sort((a, b) => b.debuts - a.debuts || a.least - b.least || a.most - b.most ||
        a.recent - b.recent || a.oldest - b.oldest)
      .map(entry => entry.match);
    const ready = new Set([
      ...candidates.filter((match) => assigned.has(match.id)),
      ...candidates.filter((match) => !assigned.has(match.id))
    ].slice(0, openSlots).map((match) => match.id));
    return matches.map((match) => {
      if (match.state === 'COMPLETE' || match.state === 'BYE' || match.state === 'IN_PROGRESS' || match.entrants.length !== 2) {
        return match;
      }
      return { ...match, state: ready.has(match.id) ? 'READY' : 'PENDING' };
    });
  }

  private static nextPowerOfTwo(value: number): number {
    let bracketSize = 1;
    while (bracketSize < value) bracketSize *= 2;
    return bracketSize;
  }

  private static buildSingleEliminationBracket(players: Player[]): Match[] {
    const matches: Match[] = [];
    const playerIds = [...players].sort((a, b) => a.seed - b.seed || a.id.localeCompare(b.id)).map((p) => p.id);
    const bracketSize = this.nextPowerOfTwo(playerIds.length);

    // Build round one from seeded player order.
    for (let i = 0; i < bracketSize / 2; i += 1) {
      const entrants = [playerIds[i], playerIds[bracketSize - i - 1]].filter(Boolean);
      matches.push({
        id: uuidv4(),
        round: 1,
        slot: i,
        entrants,
        winnerId: entrants.length === 1 ? entrants[0] : null,
        loserId: null,
        state: entrants.length === 1 ? 'BYE' : 'PENDING',
        result: null,
        stage: 'SINGLE'
      });
    }

    let previousRoundCount = matches.length;
    let round = 2;
    while (previousRoundCount > 1) {
      const roundCount = Math.ceil(previousRoundCount / 2);
      for (let slot = 0; slot < roundCount; slot += 1) {
        matches.push({
          id: uuidv4(),
          round,
          slot,
          entrants: [],
          winnerId: null,
          loserId: null,
          state: 'PENDING',
          result: null,
          stage: 'SINGLE'
        });
      }
      previousRoundCount = roundCount;
      round += 1;
    }

    return this.refreshFutureMatches(matches);
  }

  private static getMatchWinner(match: Match): string | null {
    if (match.state === 'COMPLETE') return match.winnerId;
    if (match.state === 'BYE') return match.winnerId ?? match.entrants[0] ?? null;
    return null;
  }

  private static refreshFutureMatches(matches: Match[], tableCount = 0, assignments: Record<string, string> = {}): Match[] {
    const updated = matches.map((match) => ({
      ...match,
      entrants: Array.isArray(match.entrants) ? [...match.entrants.filter(Boolean)] : []
    }));
    const maxRound = Math.max(...updated.map((m) => m.round), 1);

    for (let round = 2; round <= maxRound; round += 1) {
      const roundMatches = updated.filter((m) => m.round === round).sort((a, b) => a.slot - b.slot);
      for (let index = 0; index < roundMatches.length; index += 1) {
        const match = roundMatches[index];
        if (match.state === 'COMPLETE' || match.state === 'IN_PROGRESS') continue;

        const feederA = updated.find((m) => m.round === round - 1 && m.slot === match.slot * 2);
        const feederB = updated.find((m) => m.round === round - 1 && m.slot === (match.slot * 2) + 1);
        const winnerA = feederA ? this.getMatchWinner(feederA) : null;
        const winnerB = feederB ? this.getMatchWinner(feederB) : null;

        const entrants = [winnerA, winnerB].filter((id): id is string => Boolean(id));
        const nextMatch: Match = {
          ...match,
          entrants,
          state: 'PENDING',
          winnerId: null,
          loserId: null,
          result: null
        };

        if (entrants.length === 2) {
          updated[updated.indexOf(match)] = nextMatch;
          continue;
        }

        if (entrants.length === 1) {
          const missingFeeder = !feederA || !feederB;
          updated[updated.indexOf(match)] = {
            ...nextMatch,
            state: missingFeeder ? 'BYE' : 'PENDING',
            winnerId: missingFeeder ? entrants[0] : null,
            loserId: null,
            result: null
          };
          continue;
        }

        updated[updated.indexOf(match)] = nextMatch;
      }
    }

    if (tableCount > 0) {
      const tableLimit = Math.max(1, Math.floor(tableCount));
      const schedulableMatches = updated
        .filter(
          (match) =>
            match.entrants.length === 2 &&
            match.state !== 'COMPLETE' &&
            match.state !== 'BYE'
        )
        .sort((a, b) => (a.round === b.round ? a.slot - b.slot : a.round - b.round));

      const inProgressMatches = schedulableMatches.filter((match) => match.state === 'IN_PROGRESS');
      const inProgressIds = new Set(inProgressMatches.map((match) => match.id));
      const openTableSlots = Math.max(0, tableLimit - inProgressMatches.length);
      const readyIds = new Set<string>();

      const assigned = new Set(Object.values(assignments));
      const prioritizedMatches = [
        ...schedulableMatches.filter((match) => assigned.has(match.id)),
        ...schedulableMatches.filter((match) => !assigned.has(match.id))
      ];
      for (const match of prioritizedMatches) {
        if (inProgressIds.has(match.id)) continue;
        if (readyIds.size < openTableSlots) {
          readyIds.add(match.id);
        }
      }

      for (let index = 0; index < updated.length; index += 1) {
        const match = updated[index];
        if (match.state === 'COMPLETE' || match.state === 'BYE' || match.entrants.length !== 2 || inProgressIds.has(match.id)) {
          continue;
        }
        updated[index] = {
          ...match,
          state: readyIds.has(match.id) ? 'READY' : 'PENDING'
        };
      }
    }

    return updated;
  }
}
