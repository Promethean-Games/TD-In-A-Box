import { useState } from 'react';
import { formatRaceSummary, type Tournament } from '@/lib/tournament';
import RaceSettingsFields, { type RaceSettings } from './RaceSettingsFields';

export default function RaceSettingsEditor({ tournament, onApply }: {
  tournament: Tournament;
  onApply: (winnersRaceTo: number, losersRaceTo: number) => void;
}) {
  const twoSided = tournament.format === 'DOUBLE_ELIMINATION';
  const current: RaceSettings = {
    independent: twoSided && tournament.winnersRaceTo !== tournament.losersRaceTo,
    winners: tournament.winnersRaceTo,
    losers: twoSided ? tournament.losersRaceTo : tournament.winnersRaceTo
  };
  const [draft, setDraft] = useState(current);
  const losers = twoSided && draft.independent ? draft.losers : draft.winners;
  const changed = draft.winners !== current.winners || losers !== current.losers;

  const apply = () => {
    const next = formatRaceSummary({ format: tournament.format, winnersRaceTo: draft.winners, losersRaceTo: losers });
    if (!window.confirm(
      `Change to ${next}?\n\nOnly matches that have not started will use the new race. ` +
      'Matches on a table and completed matches keep their current race.'
    )) return;
    onApply(draft.winners, losers);
  };

  return (
    <details className="bracket-setup-card bracket-accordion">
      <summary className="bracket-accordion-summary">
        <span className="bracket-accordion-title">Race Settings · {formatRaceSummary(tournament)}</span>
      </summary>
      <div className="bracket-accordion-content">
        <RaceSettingsFields twoSided={twoSided} value={draft} onChange={setDraft} />
        <button type="button" className="primary-action bracket-setup-btn" disabled={!changed} onClick={apply}>
          Apply race change
        </button>
      </div>
    </details>
  );
}
