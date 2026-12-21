import { useEffect, useState } from 'react';
import { loadLobbyConfiguration, saveLobbyConfiguration, type LobbyConfiguration } from '@/lib/tdtvLobby';

export default function AdminLobby() {
  const [config, setConfig] = useState<LobbyConfiguration | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    setBusy(true);
    setError('');
    try {
      setConfig(await loadLobbyConfiguration());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to load lobby slides.');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { void refresh(); }, []);

  const save = async () => {
    if (!config) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updatedAt = await saveLobbyConfiguration(config);
      setConfig({ ...config, updatedAt });
      setNotice('Lobby messages saved. Viewers update within 30 seconds.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save lobby slides.');
    } finally {
      setBusy(false);
    }
  };
  const move = (index: number, direction: number) => {
    if (!config) return;
    const slides = [...config.slides];
    const target = index + direction;
    if (target < 0 || target >= slides.length) return;
    [slides[index], slides[target]] = [slides[target], slides[index]];
    setConfig({ ...config, slides });
  };

  return (
    <div className="admin-page-content">
      {error && <div className="admin-alert admin-alert--warning" role="alert">{error}</div>}
      {notice && <div className="admin-alert admin-alert--success" role="status">{notice}</div>}
      <section className="admin-card">
        <div className="admin-card__heading">
          <div><h2>Channel 00 lobby messages</h2><p>Slides rotate every 15 seconds. Keep at least one slide.</p></div>
          <button type="button" className="admin-button admin-button--secondary" disabled={busy} onClick={() => void refresh()}>Reload saved slides</button>
        </div>
        {config ? (
          <>
            {config.slides.map((slide, index) => (
              <fieldset key={slide.id} className="admin-lobby-slide" disabled={busy}>
                <legend>Slide {index + 1}</legend>
                <label>Title
                  <input value={slide.title} maxLength={100} onChange={(event) => {
                    setConfig({ ...config, slides: config.slides.map((item, i) => i === index ? { ...item, title: event.target.value } : item) });
                  }} />
                </label>
                <label>Message
                  <textarea value={slide.body} maxLength={500} rows={3} onChange={(event) => {
                    setConfig({ ...config, slides: config.slides.map((item, i) => i === index ? { ...item, body: event.target.value } : item) });
                  }} />
                </label>
                <div className="admin-overlay-actions">
                  <button type="button" className="admin-button admin-button--secondary" disabled={index === 0} onClick={() => move(index, -1)}>Move up</button>
                  <button type="button" className="admin-button admin-button--secondary" disabled={index === config.slides.length - 1} onClick={() => move(index, 1)}>Move down</button>
                  <button type="button" className="admin-button admin-button--secondary" disabled={config.slides.length === 1} onClick={() => setConfig({ ...config, slides: config.slides.filter((_, i) => i !== index) })}>Remove</button>
                </div>
              </fieldset>
            ))}
            <div className="admin-overlay-actions">
              <button type="button" className="admin-button admin-button--secondary" disabled={busy || config.slides.length >= 10} onClick={() => setConfig({
                ...config, slides: [...config.slides, { id: crypto.randomUUID(), title: '', body: '' }]
              })}>Add slide</button>
              <button type="button" className="admin-button admin-button--primary" disabled={busy || config.slides.some((slide) => !slide.title.trim() || !slide.body.trim())} onClick={() => void save()}>Save lobby messages</button>
            </div>
          </>
        ) : !error && <p>Loading lobby messages...</p>}
      </section>
    </div>
  );
}
