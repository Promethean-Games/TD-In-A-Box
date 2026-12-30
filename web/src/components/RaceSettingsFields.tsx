import './RaceSettingsFields.css';

const RACE_OPTIONS = Array.from({ length: 11 }, (_, index) => index + 1);

export interface RaceSettings {
  independent: boolean;
  winners: number;
  losers: number;
}

function RaceSelect({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="form-group compact">
      <span>{label}</span>
      <select className="form-input" value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {RACE_OPTIONS.map((race) => <option key={race} value={race}>{race}</option>)}
      </select>
    </label>
  );
}

export default function RaceSettingsFields({ twoSided, value, onChange }: {
  twoSided: boolean;
  value: RaceSettings;
  onChange: (value: RaceSettings) => void;
}) {
  const same = !twoSided || !value.independent;
  return (
    <div className="race-settings">
      {twoSided && (
        <fieldset className="race-settings__mode">
          <legend>Race length</legend>
          {[false, true].map((independent) => (
            <label key={String(independent)}>
              <input
                type="radio"
                name="race-mode"
                checked={value.independent === independent}
                onChange={() => onChange({ ...value, independent, losers: independent ? value.losers : value.winners })}
              />
              {independent ? 'Independent Races' : 'Same Race'}
            </label>
          ))}
        </fieldset>
      )}
      <div className="race-settings__selects">
        {same ? (
          <RaceSelect label="Race To" value={value.winners}
            onChange={(race) => onChange({ ...value, winners: race, losers: race })} />
        ) : (
          <>
            <RaceSelect label="Winners' Side" value={value.winners}
              onChange={(winners) => onChange({ ...value, winners })} />
            <RaceSelect label="Losers' Side" value={value.losers}
              onChange={(losers) => onChange({ ...value, losers })} />
          </>
        )}
      </div>
    </div>
  );
}
