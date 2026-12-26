import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import type { AppUser } from '@/lib/auth';
import { trackConversion } from '@/lib/conversionAnalytics';
import './DirectorWelcomeModal.css';

export default function DirectorWelcomeModal({ user }: { user: AppUser }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const { id, role, tier, directorAccess } = user;
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    if (!supabase || (role !== 'TD' && !(role === 'USER' && directorAccess)) || tier !== 'BASIC') return;
    void supabase.from('director_welcome').select('dismissed_at').eq('user_id', id).maybeSingle()
      .then(({ data, error: loadError }) => {
        if (loadError) console.error('Unable to load director welcome state.', loadError);
        else if (active && data && !data.dismissed_at) {
          setVisible(true);
          trackConversion('welcome_modal_viewed', 'dashboard', 'general');
        }
      });
    return () => { active = false; };
  }, [id, role, tier, directorAccess]);

  useEffect(() => {
    if (visible && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [visible]);

  const dismiss = async (): Promise<boolean> => {
    if (!supabase || saving) return false;
    setSaving(true);
    setError(null);
    const { error: saveError } = await supabase.rpc('dismiss_director_welcome');
    setSaving(false);
    if (saveError) {
      setError('Unable to save your choice. Please try again.');
      return false;
    }
    dialog.current?.close();
    setVisible(false);
    return true;
  };

  if (!visible) return null;
  return (
    <dialog ref={dialog} className="director-welcome" aria-labelledby="welcome-title"
      onCancel={(event) => { event.preventDefault(); void dismiss(); }}>
      <button className="director-welcome__close" type="button" aria-label="Dismiss welcome" disabled={saving} onClick={() => void dismiss()}>×</button>
      <h1 id="welcome-title">Welcome to TDTV!</h1>
      <p>You&apos;re ready to run your first tournament.</p>
      <section className="director-welcome__offer">
        <h2>Take Your Tournaments to the Next Level</h2>
        <ul>
          <li><span aria-hidden="true">▶</span> Instant replay: revisit the moments that matter.</li>
          <li><span aria-hidden="true">📡</span> TDTV broadcasting: share your tournament with viewers.</li>
          <li><span aria-hidden="true">🎨</span> Tournament branding: give your broadcast its own identity.</li>
          <li><span aria-hidden="true">📷</span> Multi-camera support: cover more of the action.</li>
        </ul>
      </section>
      {error && <p role="alert">{error}</p>}
      <div className="director-welcome__actions">
        <Link className="director-gold-button" to="/account?section=billing"
          onClick={(event) => {
            event.preventDefault();
            trackConversion('upgrade_button_clicked', 'dashboard', 'general');
            void dismiss().then((saved) => { if (saved) navigate('/account?section=billing'); });
          }}>Upgrade to Pro+</Link>
        <button type="button" disabled={saving} onClick={() => void dismiss()}>Continue with Basic</button>
      </div>
    </dialog>
  );
}
