import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ImagePlus, RefreshCw, Trash2, Upload } from 'lucide-react';
import {
  listPlatformBroadcastOverlays,
  preloadPlatformBroadcastOverlays,
  removeBroadcastOverlayAsset,
  subscribeToPlatformBroadcastOverlays,
  updatePlatformBroadcastOverlay,
  uploadBroadcastOverlay,
  type ResolvedPlatformBroadcastOverlay
} from '@/lib/platformBroadcastOverlays';

interface PlatformBroadcastOverlaysProps {
  actorId: string;
}

export default function PlatformBroadcastOverlays({ actorId }: PlatformBroadcastOverlaysProps) {
  const [placements, setPlacements] = useState<ResolvedPlatformBroadcastOverlay[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyPlacement, setBusyPlacement] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    const next = await listPlatformBroadcastOverlays();
    const ready = await preloadPlatformBroadcastOverlays(next);
    if (ready) setPlacements(next);
    else setError('An overlay asset failed to load; the previous broadcast configuration remains active.');
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        await refresh();
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load broadcast overlays.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const unsubscribe = subscribeToPlatformBroadcastOverlays(() => {
      void load();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [refresh]);

  const save = async (
    placement: ResolvedPlatformBroadcastOverlay,
    assetPath: string | null,
    enabled: boolean
  ) => {
    setBusyPlacement(placement.placement_id);
    setError('');
    setNotice('');
    try {
      await updatePlatformBroadcastOverlay(
        placement.placement_id,
        { asset_path: assetPath, enabled },
        actorId
      );
      await refresh();
      if (placement.asset_path && placement.asset_path !== assetPath) {
        await removeBroadcastOverlayAsset(placement.asset_path);
      }
      setNotice(`${placement.placement_name} placement updated.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save the placement.');
    } finally {
      setBusyPlacement(null);
    }
  };

  const upload = async (placement: ResolvedPlatformBroadcastOverlay, file: File | undefined) => {
    if (!file) return;
    setBusyPlacement(placement.placement_id);
    setError('');
    setNotice('');
    let nextAssetPath: string | null = null;
    let configurationSaved = false;
    try {
      nextAssetPath = await uploadBroadcastOverlay(file);
      await updatePlatformBroadcastOverlay(placement.placement_id, {
        asset_path: nextAssetPath,
        enabled: placement.enabled
      }, actorId);
      configurationSaved = true;
      await refresh();
      if (placement.asset_path && placement.asset_path !== nextAssetPath) {
        await removeBroadcastOverlayAsset(placement.asset_path);
      }
      setNotice(`${placement.placement_name} logo ${placement.asset_path ? 'replaced' : 'uploaded'}.`);
    } catch (uploadError) {
      if (nextAssetPath && !configurationSaved) {
        try {
          await removeBroadcastOverlayAsset(nextAssetPath);
        } catch (cleanupError) {
          setError(`${uploadError instanceof Error ? uploadError.message : 'Unable to replace the logo.'} ${cleanupError instanceof Error ? cleanupError.message : ''}`.trim());
          setBusyPlacement(null);
          return;
        }
      }
      setError(uploadError instanceof Error
        ? configurationSaved
          ? `Logo configuration saved, but follow-up synchronization failed: ${uploadError.message}`
          : uploadError.message
        : 'Unable to replace the logo.');
    } finally {
      setBusyPlacement(null);
    }
  };

  if (loading) {
    return <section className="admin-card" aria-busy="true"><p>Loading global broadcast overlays…</p></section>;
  }

  return (
    <div className="admin-overlays">
      {error && <div className="admin-alert admin-alert--warning" role="alert">{error}</div>}
      {notice && <div className="admin-alert admin-alert--success" role="status"><CheckCircle2 size={18} />{notice}</div>}
      <section className="admin-card">
        <div className="admin-card__heading">
          <div><h2>Global logo placements</h2><p>These transparent logos are shared by every TDTV broadcast and subscription tier.</p></div>
          <button type="button" className="admin-button admin-button--secondary" onClick={() => void refresh()}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
        <p className="admin-data-note">PNG or WebP · maximum 1 MB · maximum 2048 × 2048 px. Recommended: transparent 320 × 120 px or 640 × 240 px landscape artwork. Logos keep their aspect ratio; no background is added.</p>
        <div className="admin-overlay-placements">
          {placements.map((placement) => (
            <article className="admin-overlay-placement" key={placement.placement_id}>
              <div className="admin-overlay-placement__heading">
                <div><span className="admin-eyebrow">{placement.position.replace('-', ' ')}</span><h3>{placement.placement_name}</h3></div>
                <label className="admin-overlay-toggle">
                  <input
                    type="checkbox"
                    checked={placement.enabled}
                    disabled={busyPlacement === placement.placement_id}
                    onChange={(event) => void save(placement, placement.asset_path, event.target.checked)}
                  />
                  <span>{placement.enabled ? 'Enabled' : 'Disabled'}</span>
                </label>
              </div>
              <div className="admin-overlay-logo" aria-label={`${placement.placement_name} logo preview`}>
                {placement.assetUrl
                  ? <img src={placement.assetUrl} alt={`${placement.placement_name} logo`} />
                  : <span>No logo uploaded</span>}
              </div>
              <div className="admin-overlay-actions">
                <label className="admin-button admin-button--primary">
                  {placement.asset_path ? <Upload size={16} /> : <ImagePlus size={16} />}
                  {placement.asset_path ? 'Replace Logo' : 'Upload Logo'}
                  <input
                    type="file"
                    accept="image/png,image/webp"
                    disabled={busyPlacement === placement.placement_id}
                    onChange={(event) => {
                      void upload(placement, event.currentTarget.files?.[0]);
                      event.currentTarget.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="admin-button admin-button--danger"
                  disabled={!placement.asset_path || busyPlacement === placement.placement_id}
                  onClick={() => void save(placement, null, placement.enabled)}
                >
                  <Trash2 size={16} /> Remove Logo
                </button>
              </div>
            </article>
          ))}
          {placements.length === 0 && <p>No global placement configuration is available. Apply the broadcast overlays migration.</p>}
        </div>
      </section>
      <section className="admin-card">
        <div className="admin-card__heading"><div><h2>Live placement preview</h2><p>Logos are anchored independently of the rotating scoreboard and replay video.</p></div></div>
        <div className="admin-overlay-broadcast-preview">
          {placements.filter((placement) => placement.enabled && placement.assetUrl).map((placement) => (
            <img
              className={`admin-overlay-broadcast-preview__logo admin-overlay-broadcast-preview__logo--${placement.position}`}
              key={placement.placement_id}
              src={placement.assetUrl!}
              alt={`${placement.placement_name} broadcast position`}
            />
          ))}
          <div className="admin-overlay-broadcast-preview__scoreboard">
            <strong>Featured Table</strong><span>Player One <b>5</b> — Player Two <b>3</b></span>
          </div>
          <span className="admin-overlay-broadcast-preview__label">16:9 broadcast frame</span>
        </div>
      </section>
    </div>
  );
}
