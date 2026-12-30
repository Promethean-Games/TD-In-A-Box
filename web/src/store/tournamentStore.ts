import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import {
  Tournament,
  TournamentCreateConfig,
  TournamentEngine,
  TournamentFormat,
  TournamentSeedMode,
  db,
  normalizeTournament,
  normalizePayoutPercentages
} from '@/lib/tournament';
import { getCurrentUser, getEffectiveTier } from '@/lib/auth';
import { clearBroadcastPublication, getBroadcastPublicationByTournamentId } from '@/lib/broadcast';
import { closeTdtvChat } from '@/lib/tdtvChat';
import {
  canCreateTemplates,
  canUseChipTournament,
  canUseModifiedElimination,
  canRegisterTournamentPlayer,
  getTierLimit,
  getTournamentPayoutPositionLimit,
  getTournamentPlayerLimit
} from '@/lib/subscription';

function endTournamentChat(tournamentId: string): void {
  void closeTdtvChat(tournamentId).catch((error: unknown) => {
    console.warn('Unable to close TDTV comments for tournament.', error);
  });
}

export interface TournamentStore {
  tournaments: Tournament[];
  currentTournament: Tournament | null;
  loading: boolean;
  error: string | null;

  // Actions
  setCurrentTournament: (tournament: Tournament | null) => void;
  createTournament: (
    name: string,
    format: TournamentFormat,
    config?: TournamentCreateConfig
  ) => Tournament;
  fetchTournaments: () => void;
  fetchTournament: (id: string) => void;
  addPlayer: (tournamentId: string, playerName: string, byeId?: string) => boolean;
  removePlayer: (tournamentId: string, playerId: string) => void;
  updateTournament: (tournamentId: string, updates: Partial<Tournament>) => void;
  deleteTournament: (tournamentId: string) => void;
  reorderPlayers: (tournamentId: string, orderedPlayerIds: string[], seedingMethod: TournamentSeedMode) => void;
  generateBracket: (tournamentId: string) => void;
  startTournament: (tournamentId: string) => void;
  completeMatch: (tournamentId: string, matchId: string, winnerId: string, score?: string) => void;
  updateRaceSettings: (tournamentId: string, winnersRaceTo: number, losersRaceTo: number) => void;
  hydrate: () => void;
  reset: () => void;
  clearError: () => void;
}

function normalizePersistedTournaments(value: unknown): Tournament[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => normalizeTournament(entry as Partial<Tournament>))
    .filter((entry): entry is Tournament => Boolean(entry));
}

export const useTournamentStore = create<TournamentStore>()(
  devtools(
    persist(
      (set, get) => ({
        tournaments: db.getAll(),
        currentTournament: null,
        loading: false,
        error: db.getStorageError(),

        setCurrentTournament: (tournament) => set({ currentTournament: tournament }),

        createTournament: (name, format, config = {}) => {
          set({ loading: true, error: null });
          try {
            const accessTier = getEffectiveTier(getCurrentUser());
            const currentTournaments = get().tournaments;
            const templateCount = currentTournaments.filter((tournament) => tournament.isTemplate).length;
            const savedRecordCount = currentTournaments.filter((tournament) => !tournament.isTemplate).length;
            const templateLimit = getTierLimit(accessTier, 'templates');
            const savedRecordLimit = getTierLimit(accessTier, 'savedTournamentRecords');
            const payoutLimit = getTournamentPayoutPositionLimit(accessTier);
            if (config.payoutPositions !== undefined &&
                (!Number.isInteger(config.payoutPositions) || config.payoutPositions < 1 ||
                 (payoutLimit !== null && config.payoutPositions > payoutLimit))) {
              throw new Error(`Payout positions must be a positive whole number${payoutLimit !== null ? ` (maximum ${payoutLimit})` : ''}.`);
            }

            if (format === 'MODIFIED_ELIMINATION' && !canUseModifiedElimination(accessTier)) {
              throw new Error('Modified Elimination requires Pro, Pro+, Venue, or Internal access.');
            }

            if (format === 'CHIP_TOURNAMENT' && !canUseChipTournament(accessTier)) {
              throw new Error('Chip Tournament requires Pro, Pro+, Venue, or Internal access.');
            }

            if (config.isTemplate) {
              if (!canCreateTemplates(accessTier)) {
                throw new Error('Tournament templates require Pro, Pro+, Venue, or Internal access.');
              }
              if (templateLimit !== null && templateCount >= templateLimit) {
                throw new Error(`Template limit reached for your tier (${templateLimit}).`);
              }
            } else if (savedRecordLimit !== null && savedRecordCount >= savedRecordLimit) {
              throw new Error(`Saved tournament record limit reached for your tier (${savedRecordLimit}).`);
            }

            const tournament = db.create(name, format, config);
            if (!tournament || !tournament.id) {
              throw new Error('Tournament creation returned no valid record.');
            }
            set((state) => ({
              tournaments: [tournament, ...state.tournaments],
              currentTournament: tournament,
              loading: false
            }));
            return tournament;
          } catch (error) {
            set({ error: `Failed to create tournament: ${error}`, loading: false });
            throw error;
          }
        },

        fetchTournaments: () => {
          set({ loading: true, error: null });
          try {
            const tournaments = db.getAll();
            set({ tournaments, loading: false, error: db.getStorageError() });
          } catch (error) {
            set({ error: `Failed to fetch tournaments: ${error}`, loading: false });
          }
        },

        fetchTournament: (id) => {
          set({ loading: true, error: null });
          try {
            const tournament = db.getById(id);
            if (tournament) {
              set({ currentTournament: tournament, loading: false });
            } else {
              set({ error: 'Tournament not found', loading: false });
            }
          } catch (error) {
            set({ error: `Failed to fetch tournament: ${error}`, loading: false });
          }
        },

        addPlayer: (tournamentId, playerName, byeId) => {
          set({ loading: true, error: null });
          try {
            const tournament = db.getById(tournamentId);
            if (!tournament) throw new Error('Tournament not found');
            const accessTier = getEffectiveTier(getCurrentUser());
            const playerLimit = getTournamentPlayerLimit(accessTier);
            if (!canRegisterTournamentPlayer(accessTier, tournament.players.length)) {
              throw new Error(`Tournament player limit reached for your tier (${playerLimit}).`);
            }

            const updated = byeId
              ? TournamentEngine.addLatePlayer(tournament, playerName, byeId)
              : TournamentEngine.addPlayer(tournament, playerName);
            set((state) => ({
              currentTournament: updated,
              tournaments: state.tournaments.map((t) => (t.id === updated.id ? updated : t)),
              loading: false
            }));
            return true;
          } catch (error) {
            set({ error: `Failed to add player: ${error}`, loading: false });
            return false;
          }
        },

        removePlayer: (tournamentId, playerId) => {
          set({ loading: true, error: null });
          try {
            const tournament = db.getById(tournamentId);
            if (!tournament) throw new Error('Tournament not found');

            const updated = TournamentEngine.removePlayer(tournament, playerId);
            set((state) => ({
              currentTournament: updated,
              tournaments: state.tournaments.map((t) => (t.id === updated.id ? updated : t)),
              loading: false
            }));
          } catch (error) {
            set({ error: `Failed to remove player: ${error}`, loading: false });
          }
        },

        updateTournament: (tournamentId, updates) => {
          set({ loading: true, error: null });
          try {
            const tournament = db.getById(tournamentId);
            if (!tournament) throw new Error('Tournament not found');

            if (updates.players) {
              const limit = getTournamentPlayerLimit(getEffectiveTier(getCurrentUser()));
              const existingIds = new Set(tournament.players.map((player) => player.id));
              if (limit !== null && updates.players.length > limit &&
                  (updates.players.length > tournament.players.length ||
                   updates.players.some((player) => !existingIds.has(player.id)))) {
                throw new Error(`Tournament player limit reached for your tier (${limit}).`);
              }
            }

            if (updates.payoutPositions !== undefined) {
              const limit = getTournamentPayoutPositionLimit(getEffectiveTier(getCurrentUser()));
              if (!Number.isInteger(updates.payoutPositions) || updates.payoutPositions < 1 ||
                  (limit !== null && updates.payoutPositions > limit)) {
                throw new Error(`Invalid payout position count${limit !== null ? ` (maximum ${limit})` : ''}.`);
              }
              if (tournament.players.length > 0 && updates.payoutPositions > tournament.players.length) {
                throw new Error('Payout positions cannot exceed registered players.');
              }
            }
            const merged = { ...tournament, ...updates, id: tournament.id };
            const nextPayoutPositions = Math.max(1, Number(merged.payoutPositions || 1));
            const recalculated = TournamentEngine.calculatePayouts(merged);
            const updated = db.update({
              ...merged,
              payoutPositions: nextPayoutPositions,
              payoutPercentages: normalizePayoutPercentages(merged.payoutPercentages, nextPayoutPositions),
              payouts: recalculated.payouts
            });
            if (tournament.status !== 'COMPLETED' && updated.status === 'COMPLETED') {
              endTournamentChat(updated.id);
            }
            set((state) => ({
              currentTournament: state.currentTournament?.id === updated.id ? updated : state.currentTournament,
              tournaments: state.tournaments.map((t) => (t.id === updated.id ? updated : t)),
              loading: false
            }));
          } catch (error) {
            set({ error: `Failed to update tournament: ${error}`, loading: false });
          }
        },

        deleteTournament: (tournamentId) => {
          set({ loading: true, error: null });
          try {
            const publication = getBroadcastPublicationByTournamentId(tournamentId);
            if (publication) clearBroadcastPublication(publication.channelId);
            db.delete(tournamentId);
            set((state) => ({
              currentTournament: state.currentTournament?.id === tournamentId ? null : state.currentTournament,
              tournaments: state.tournaments.filter((t) => t.id !== tournamentId),
              loading: false
            }));
          } catch (error) {
            set({ error: `Failed to delete tournament: ${error}`, loading: false });
          }
        },

        reorderPlayers: (tournamentId, orderedPlayerIds, seedingMethod) => {
          set({ loading: true, error: null });
          try {
            const tournament = db.getById(tournamentId);
            if (!tournament) throw new Error('Tournament not found');

            const updated = TournamentEngine.reorderPlayers(tournament, orderedPlayerIds, seedingMethod);
            set((state) => ({
              currentTournament: updated,
              tournaments: state.tournaments.map((t) => (t.id === updated.id ? updated : t)),
              loading: false
            }));
          } catch (error) {
            set({ error: `Failed to reorder players: ${error}`, loading: false });
          }
        },

        generateBracket: (tournamentId) => {
          set({ loading: true, error: null });
          try {
            const tournament = db.getById(tournamentId);
            if (!tournament) throw new Error('Tournament not found');

            const updated = TournamentEngine.generateBracket(tournament);
            set((state) => ({
              currentTournament: updated,
              tournaments: state.tournaments.map((t) => (t.id === updated.id ? updated : t)),
              loading: false
            }));
          } catch (error) {
            set({ error: `Failed to generate bracket: ${error}`, loading: false });
          }
        },

        startTournament: (tournamentId) => {
          set({ loading: true, error: null });
          try {
            const tournament = db.getById(tournamentId);
            if (!tournament) throw new Error('Tournament not found');
            const accessTier = getEffectiveTier(getCurrentUser());
            const activeTournamentLimit = getTierLimit(accessTier, 'activeTournaments');
            const activeTournamentCount = get()
              .tournaments
              .filter((entry) => !entry.isTemplate && entry.status === 'ACTIVE' && entry.id !== tournamentId)
              .length;

            if (tournament.status !== 'ACTIVE' && activeTournamentLimit !== null && activeTournamentCount >= activeTournamentLimit) {
              throw new Error(`Active tournament limit reached for your tier (${activeTournamentLimit}).`);
            }

            const updated = TournamentEngine.startTournament(tournament);
            set((state) => ({
              currentTournament: updated,
              tournaments: state.tournaments.map((t) => (t.id === updated.id ? updated : t)),
              loading: false
            }));
          } catch (error) {
            set({ error: `Failed to start tournament: ${error}`, loading: false });
          }
        },

        completeMatch: (tournamentId, matchId, winnerId, score) => {
          set({ loading: true, error: null });
          try {
            const tournament = db.getById(tournamentId);
            if (!tournament) throw new Error('Tournament not found');

            const updated = TournamentEngine.completeMatch(tournament, matchId, winnerId, score || '');
            if (updated.status === 'COMPLETED') endTournamentChat(updated.id);
            set((state) => ({
              currentTournament: updated,
              tournaments: state.tournaments.map((t) => (t.id === updated.id ? updated : t)),
              loading: false
            }));
          } catch (error) {
            set({ error: `Failed to complete match: ${error}`, loading: false });
          }
        },

        updateRaceSettings: (tournamentId, winnersRaceTo, losersRaceTo) => {
          set({ loading: true, error: null });
          try {
            const tournament = db.getById(tournamentId);
            if (!tournament) throw new Error('Tournament not found');
            const updated = TournamentEngine.updateRaceSettings(tournament, winnersRaceTo, losersRaceTo);
            set((state) => ({
              currentTournament: updated,
              tournaments: state.tournaments.map((t) => (t.id === updated.id ? updated : t)),
              loading: false
            }));
          } catch (error) {
            set({ error: `Failed to update race settings: ${error}`, loading: false });
          }
        },

        hydrate: () => {
          const tournaments = db.getAll();
          const currentId = get().currentTournament?.id;
          const fallbackCurrentTournament = currentId ? db.getById(currentId) ?? null : null;
          set({
            tournaments,
            currentTournament: fallbackCurrentTournament,
            error: db.getStorageError()
          });
        },

        reset: () => {
          set({
            tournaments: [],
            currentTournament: null,
            loading: false,
            error: null
          });
        },

        clearError: () => {
          set({ error: null });
        }
      }),
      {
        name: 'tournament-store',
        merge: (persistedState, currentState) => {
          const persisted = persistedState as Partial<TournamentStore> | undefined;
          const tournaments = normalizePersistedTournaments(persisted?.tournaments);
          const currentTournamentId =
            persisted?.currentTournament && typeof persisted.currentTournament.id === 'string'
              ? persisted.currentTournament.id
              : null;
          const normalizedCurrentTournament =
            (currentTournamentId ? tournaments.find((tournament) => tournament.id === currentTournamentId) : null) ??
            normalizeTournament(persisted?.currentTournament as Partial<Tournament> | null | undefined) ??
            null;

          return {
            ...currentState,
            ...persisted,
            tournaments,
            currentTournament: normalizedCurrentTournament,
            loading: false,
            error: null
          };
        }
      }
    )
  )
);

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === 'tdiab_tournaments') {
      useTournamentStore.getState().hydrate();
    }
  });
}
