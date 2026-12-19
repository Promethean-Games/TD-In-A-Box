import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  getTdLogoDefaults, initializeTournamentLogos, saveTdLogos, tdLogoUrl, uploadTdLogo,
  type TdBroadcastLogos
} from '@/lib/tdBroadcastLogos';
import './TdLogoManager.css';

type Placement = keyof TdBroadcastLogos;

export default function TdLogoManager({ ownerId, tournamentId, onChange }: {
  ownerId: string;
  tournamentId?: string;
  onChange?: (logos: TdBroadcastLogos | null) => void;
}) {
  const [logos, setLogos] = useState<TdBroadcastLogos | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    let active = true;
    generation.current += 1;
    setLogos(null);
    onChange?.(null);
    setError('');
    const load = tournamentId ? initializeTournamentLogos(tournamentId) : getTdLogoDefaults(ownerId);
    void load.then((result) => {
      if (active) {
        setLogos(result);
        onChange?.(result);
      }
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Unable to load broadcast logos.');
    });
    return () => { active = false; generation.current += 1; };
  }, [ownerId, tournamentId, onChange, retry]);

  const update = async (placement: Placement, file: File | null) => {
    if (!logos) return;
    const requestGeneration = generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const path = file ? await uploadTdLogo(ownerId, file) : null;
      const next = { ...logos, [placement]: path };
      await saveTdLogos(ownerId, tournamentId ?? '', next);
      if (generation.current === requestGeneration) {
        setLogos(next);
        onChange?.(next);
        setNotice(tournamentId ? 'Tournament logo saved.' : 'Default logo saved.');
      }
    } catch (failure) {
      if (generation.current === requestGeneration) {
        setError(failure instanceof Error ? failure.message : 'Unable to save broadcast logo.');
      }
    } finally {
      if (generation.current === requestGeneration) setBusy(false);
    }
  };

  return (
    <section className="td-logo-manager">
      <h3>{tournamentId ? 'Tournament logo overlays' : 'Default broadcast logos'}</h3>
      <p>{tournamentId
        ? 'These two placements are unique to this tournament. Initial logos come from your account defaults.'
        : 'Used when a tournament first opens its broadcast settings. Changing defaults does not change existing tournament logos.'}</p>
      {tournamentId && <p><Link to="/account?section=profile">Manage default logos in account settings</Link></p>}
      {error && <p role="alert" className="td-logo-manager__error">{error}</p>}
      {error && !logos && <button type="button" onClick={() => setRetry((value) => value + 1)}>Retry loading logos</button>}
      {notice && <p role="status">{notice}</p>}
      {!logos && !error && <p role="status">Loading logo settings...</p>}
      {logos && <div className="td-logo-manager__placements">
        {([
          ['top_center_path', 'Top center'],
          ['bottom_right_path', 'Lower right']
        ] as const).map(([placement, label]) => (
          <div className="td-logo-manager__placement" key={placement}>
            <strong>{label}</strong>
            {logos[placement] && <img src={tdLogoUrl(logos[placement]) ?? undefined} alt={`${label} logo`} />}
            <label>
              <span>{logos[placement] ? 'Replace logo' : 'Choose logo'}</span>
              <input type="file" accept="image/png,image/webp" disabled={busy}
                aria-label={`${label} logo`}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void update(placement, file);
                }} />
            </label>
            {logos[placement] && <button type="button" disabled={busy} onClick={() => void update(placement, null)}>Remove from placement</button>}
          </div>
        ))}
      </div>}
      <small>Transparent PNG or WebP, up to 1 MB and 2048 × 2048 pixels.</small>
    </section>
  );
}
