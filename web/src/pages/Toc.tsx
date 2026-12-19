import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getTocStandings, listTocSeasons, saveTocSeason, tournamentFallsInSeason, type TocSeason, type TocSeasonInput } from '@/lib/toc';
import type { Tournament } from '@/lib/tournament';
import { useTournamentStore } from '@/store/tournamentStore';
import './Toc.css';

const emptyRules: TocSeasonInput = {
  name: '', starts_on: '', ends_on: '', appearances_required: 1, podiums_required: 1,
  podium_cutoff: 3, qualification_rule: 'BOTH'
};

function PlacementEditor({ tournament, cutoff }: { tournament: Tournament; cutoff: number }) {
  const { updateTournament } = useTournamentStore();
  const count = Math.min(cutoff, tournament.players.length);
  const [placements, setPlacements] = useState<string[]>(() =>
    Array.from({ length: count }, (_, index) => tournament.tocPlacements?.[index] ?? '')
  );
  const [message, setMessage] = useState('');
  useEffect(() => {
    setPlacements(Array.from({ length: count }, (_, index) => tournament.tocPlacements?.[index] ?? ''));
  }, [count, tournament.id, tournament.tocPlacements]);

  const save = () => {
    if (count === 0 || placements.some((id) => !id) || new Set(placements).size !== count) {
      setMessage('Select a different player for each place.');
      return;
    }
    updateTournament(tournament.id, { tocPlacements: placements });
    const error = useTournamentStore.getState().error;
    setMessage(error || 'Placements saved.');
  };

  return (
    <details className="toc-placements">
      <summary>Confirm top {count} placements</summary>
      <p>Enter the final order, including unlinked players. Only linked players count toward qualification.</p>
      {placements.map((id, index) => (
        <label key={index}>
          Place {index + 1}
          <select value={id} onChange={(event) => setPlacements((current) =>
            current.map((value, position) => position === index ? event.target.value : value)
          )}>
            <option value="">Select player</option>
            {tournament.players.map((player) => <option key={player.id} value={player.id}>{player.displayName}</option>)}
          </select>
        </label>
      ))}
      <button type="button" onClick={save}>Save placements</button>
      {message && <p role="status">{message}</p>}
    </details>
  );
}

export default function Toc() {
  const { tournaments, fetchTournaments, error: tournamentError } = useTournamentStore();
  const [seasons, setSeasons] = useState<TocSeason[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [rules, setRules] = useState<TocSeasonInput>(emptyRules);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    fetchTournaments();
    let active = true;
    void listTocSeasons().then((items) => {
      if (!active) return;
      setSeasons(items);
      setSelectedId(items[0]?.id ?? '');
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Unable to load seasons.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [fetchTournaments]);

  const selected = seasons.find((season) => season.id === selectedId);
  useEffect(() => {
    setRules(selected ? {
      name: selected.name, starts_on: selected.starts_on, ends_on: selected.ends_on,
      appearances_required: selected.appearances_required, podiums_required: selected.podiums_required,
      podium_cutoff: selected.podium_cutoff, qualification_rule: selected.qualification_rule
    } : emptyRules);
  }, [selected]);
  const seasonTournaments = useMemo(() => selected
    ? tournaments.filter((tournament) => !tournament.isTemplate && tournament.tocSeasonId === selected.id)
    : [], [selected, tournaments]);
  const standings = useMemo(() => selected ? getTocStandings(selected, seasonTournaments) : [], [selected, seasonTournaments]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!rules.name.trim() || !rules.starts_on || !rules.ends_on || rules.ends_on < rules.starts_on ||
        !Number.isInteger(rules.appearances_required) || rules.appearances_required < 1 || rules.appearances_required > 10000 ||
        !Number.isInteger(rules.podiums_required) || rules.podiums_required < 1 || rules.podiums_required > 10000 ||
        !Number.isInteger(rules.podium_cutoff) || rules.podium_cutoff < 1 || rules.podium_cutoff > 128) {
      setError('Enter a season name, valid dates, positive whole-number requirements, and a cutoff from 1 to 128.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const saved = await saveTocSeason({ ...rules, name: rules.name.trim() }, selected);
      setSeasons((current) => [saved, ...current.filter((season) => season.id !== saved.id)]);
      setSelectedId(saved.id);
      setNotice('Season settings saved.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save season.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="toc-page">
      <header>
        <Link to="/">← Dashboard</Link>
        <h1>Tournament of Champions</h1>
        <p>Manage seasons, participating tournaments, and qualifiers.</p>
      </header>
      {loading && <p role="status">Loading seasons...</p>}
      {error && <p className="toc-error" role="alert">{error}</p>}
      {tournamentError && <p className="toc-error" role="alert">{tournamentError}</p>}
      {notice && <p role="status">{notice}</p>}
      {!loading && (
        <>
          <div className="toc-season-select">
            <label htmlFor="toc-selected-season">Season</label>
            <select id="toc-selected-season" value={selectedId} onChange={(event) => {
              setSelectedId(event.target.value); setError(''); setNotice('');
            }}>
              <option value="">New season</option>
              {seasons.map((season) => <option key={season.id} value={season.id}>{season.name}</option>)}
            </select>
          </div>
          <section className="toc-panel">
            <h2>{selected ? 'ToC settings' : 'Create a ToC season'}</h2>
            <form className="toc-settings" onSubmit={(event) => void submit(event)}>
              <label>Season name<input required maxLength={120} value={rules.name} onChange={(event) => setRules({ ...rules, name: event.target.value })} /></label>
              <label>Start date<input required type="date" value={rules.starts_on} onChange={(event) => setRules({ ...rules, starts_on: event.target.value })} /></label>
              <label>End date<input required type="date" value={rules.ends_on} onChange={(event) => setRules({ ...rules, ends_on: event.target.value })} /></label>
              <label>Appearances needed<input required type="number" min="1" max="10000" value={rules.appearances_required} onChange={(event) => setRules({ ...rules, appearances_required: Number(event.target.value) })} /></label>
              <label>Podium finishes needed<input required type="number" min="1" max="10000" value={rules.podiums_required} onChange={(event) => setRules({ ...rules, podiums_required: Number(event.target.value) })} /></label>
              <label>Podium cutoff (top places)<input required type="number" min="1" max="128" value={rules.podium_cutoff} onChange={(event) => setRules({ ...rules, podium_cutoff: Number(event.target.value) })} /></label>
              <label>Qualify when<select value={rules.qualification_rule} onChange={(event) => setRules({ ...rules, qualification_rule: event.target.value === 'EITHER' ? 'EITHER' : 'BOTH' })}>
                <option value="BOTH">Both requirements are met</option>
                <option value="EITHER">Either requirement is met</option>
              </select></label>
              <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save season'}</button>
            </form>
          </section>
          {selected && (
            <>
              <section className="toc-panel">
                <h2>Season tournaments</h2>
                <p>Only completed tournaments dated within the season count. <Link to="/tournament/new">Create a tournament</Link></p>
                {seasonTournaments.length === 0 ? <p>No tournaments enrolled.</p> : (
                  <div className="toc-table-wrap"><table>
                    <thead><tr><th>Tournament</th><th>Date</th><th>Status</th><th>Final placements</th></tr></thead>
                    <tbody>{seasonTournaments.map((tournament) => (
                      <tr key={tournament.id}>
                        <td><Link to={`/tournament/${tournament.id}`}>{tournament.name}</Link>
                          {tournament.players.some((player) => player.identityMode !== 'LINKED' || !player.universalProfileId) &&
                            <p>Some players are not linked and cannot qualify.</p>}
                        </td>
                        <td>{tournament.tocEventDate || (tournament.date ? new Date(tournament.date).toLocaleDateString() : 'No date')}
                          {!tournamentFallsInSeason(tournament, selected) && <p>Outside season dates; not counted</p>}
                        </td>
                        <td>{tournament.status.replace(/_/g, ' ')}</td>
                        <td>{tournament.status === 'COMPLETED'
                          ? <PlacementEditor key={`${tournament.id}-${selected.podium_cutoff}`} tournament={tournament} cutoff={selected.podium_cutoff} />
                          : 'Available after completion'}</td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                )}
              </section>
              <section className="toc-panel">
                <h2>Qualifiers</h2>
                <p>Only players linked to a universal player ID are counted. Link each player in the roster before generating the bracket; player IDs require a qualifying paid plan. Confirm final placements for every completed tournament to calculate podiums.</p>
                {standings.length === 0 ? <p>No linked players in completed season tournaments.</p> : (
                  <div className="toc-table-wrap"><table>
                    <thead><tr><th>Player</th><th>Appearances</th><th>Podiums</th><th>Qualification</th></tr></thead>
                    <tbody>{standings.map((standing) => (
                      <tr key={standing.id}><td>{standing.name}</td><td>{standing.appearances}</td><td>{standing.podiums}</td>
                        <td>{standing.qualified ? 'Qualified' : standing.pendingPlacements > 0 ? 'Pending placements' : 'Not yet qualified'}</td></tr>
                    ))}</tbody>
                  </table></div>
                )}
              </section>
            </>
          )}
        </>
      )}
    </main>
  );
}
