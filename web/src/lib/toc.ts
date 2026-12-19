import { getCurrentUser } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import type { Tournament } from '@/lib/tournament';

export interface TocSeason {
  id: string;
  owner_id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  appearances_required: number;
  podiums_required: number;
  podium_cutoff: number;
  qualification_rule: 'BOTH' | 'EITHER';
  revision: number;
  created_at: string;
  updated_at: string;
}

export type TocSeasonInput = Pick<TocSeason, 'name' | 'starts_on' | 'ends_on' |
  'appearances_required' | 'podiums_required' | 'podium_cutoff' | 'qualification_rule'>;

function requireOwner() {
  const ownerId = getCurrentUser().id;
  if (!supabase || ownerId === 'guest-user') throw new Error('Sign in with a director account to manage ToC seasons.');
  return { client: supabase, ownerId };
}

export async function listTocSeasons(): Promise<TocSeason[]> {
  const { client, ownerId } = requireOwner();
  const { data, error } = await client.from('toc_seasons').select('*').eq('owner_id', ownerId)
    .order('starts_on', { ascending: false });
  if (error) throw new Error(`Unable to load ToC seasons: ${error.message}`);
  return (data ?? []) as TocSeason[];
}

export async function saveTocSeason(input: TocSeasonInput, season?: TocSeason): Promise<TocSeason> {
  const { client, ownerId } = requireOwner();
  const query = season
    ? client.from('toc_seasons').update(input)
      .eq('id', season.id).eq('owner_id', ownerId).eq('revision', season.revision)
    : client.from('toc_seasons').insert({ ...input, owner_id: ownerId });
  const { data, error } = await query.select('*').maybeSingle();
  if (error) throw new Error(`Unable to save ToC season: ${error.message}`);
  if (!data) throw new Error('The ToC season changed in another session. Reload it before saving.');
  return data as TocSeason;
}

export function tournamentFallsInSeason(tournament: Pick<Tournament, 'date' | 'tocEventDate'>, season: TocSeason): boolean {
  if (tournament.tocEventDate) return tournament.tocEventDate >= season.starts_on && tournament.tocEventDate <= season.ends_on;
  if (!tournament.date) return false;
  const date = new Date(tournament.date);
  if (Number.isNaN(date.getTime())) return false;
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return day >= season.starts_on && day <= season.ends_on;
}

export interface TocStanding {
  id: string;
  name: string;
  appearances: number;
  podiums: number;
  qualified: boolean;
  pendingPlacements: number;
}

export function getTocStandings(season: TocSeason, tournaments: Tournament[]): TocStanding[] {
  const standings = new Map<string, TocStanding>();
  for (const tournament of tournaments) {
    if (tournament.isTemplate || tournament.tocSeasonId !== season.id ||
        tournament.status !== 'COMPLETED' || !tournamentFallsInSeason(tournament, season)) continue;
    const seen = new Set<string>();
    for (const player of tournament.players) {
      if (player.identityMode !== 'LINKED' || !player.universalProfileId || seen.has(player.universalProfileId)) continue;
      seen.add(player.universalProfileId);
      const current = standings.get(player.universalProfileId) ?? {
        id: player.universalProfileId, name: player.displayName, appearances: 0, podiums: 0, qualified: false, pendingPlacements: 0
      };
      current.name = player.displayName;
      current.appearances += 1;
      const placements = tournament.tocPlacements ?? [];
      const requiredPlacements = Math.min(season.podium_cutoff, tournament.players.length);
      const validPlacements = placements.length >= requiredPlacements &&
        new Set(placements).size === placements.length &&
        placements.every((id) => tournament.players.some((entry) => entry.id === id));
      if (!validPlacements) current.pendingPlacements += 1;
      else if (placements.slice(0, season.podium_cutoff).some((id) =>
        tournament.players.some((entry) => entry.id === id && entry.identityMode === 'LINKED' &&
          entry.universalProfileId === player.universalProfileId)
      )) current.podiums += 1;
      standings.set(current.id, current);
    }
  }
  return Array.from(standings.values()).map((entry) => {
    const appearances = entry.appearances >= season.appearances_required;
    const podiums = entry.podiums >= season.podiums_required;
    return { ...entry, qualified: season.qualification_rule === 'BOTH' ? appearances && podiums : appearances || podiums };
  }).sort((a, b) => Number(b.qualified) - Number(a.qualified) || b.podiums - a.podiums ||
    b.appearances - a.appearances || a.name.localeCompare(b.name));
}
