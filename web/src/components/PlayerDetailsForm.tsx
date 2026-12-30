import { useEffect, useState, type FormEvent } from 'react';
import { registrationRpc, type ParticipantProfile } from '@/lib/registration';
import { supabase } from '@/lib/supabase';
import './Join.css';

export async function avatarUrl(path: string | null): Promise<string | null> {
  if (!path || !supabase) return null;
  const { data } = await supabase.storage.from('participant-avatars').createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

export default function PlayerDetailsForm({ userId, profile, submitLabel, onSubmit }: {
  userId: string;
  profile: Partial<ParticipantProfile>;
  submitLabel: string;
  onSubmit: () => Promise<void>;
}) {
  const [values, setValues] = useState({
    first: profile.firstName ?? '', last: profile.lastName ?? '',
    city: profile.city ?? '', state: profile.state ?? '', zip: profile.zip ?? ''
  });
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setValues((current) => ({
      first: current.first || (profile.firstName ?? ''), last: current.last || (profile.lastName ?? ''),
      city: current.city || (profile.city ?? ''), state: current.state || (profile.state ?? ''),
      zip: current.zip || (profile.zip ?? '')
    }));
  }, [profile.firstName, profile.lastName, profile.city, profile.state, profile.zip]);

  const field = (key: keyof typeof values, label: string, autoComplete: string, max: number, required = false) => (
    <label className="join-field">
      {label}
      <input value={values[key]} autoComplete={autoComplete} maxLength={max} required={required}
        onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))} />
    </label>
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      let path: string | null = null;
      if (photo) {
        if (!supabase) throw new Error('Photo upload is unavailable.');
        if (photo.size > 2 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) {
          throw new Error('Choose a JPG, PNG or WebP photo under 2 MB.');
        }
        path = `${userId}/avatar`;
        const { error: uploadError } = await supabase.storage.from('participant-avatars')
          .upload(path, photo, { upsert: true, contentType: photo.type });
        if (uploadError) throw new Error('Unable to upload your photo. Remove it to continue without one.');
      }
      await registrationRpc('save_my_participant_profile', {
        p_first: values.first, p_last: values.last, p_city: values.city || null,
        p_state: values.state || null, p_zip: values.zip || null, p_avatar_path: path
      });
      await onSubmit();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save your details.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="join-card" onSubmit={(event) => void submit(event)}>
      <h2>Your player details</h2>
      <p className="join-muted">Your first and last name appear on the public bracket.</p>
      {field('first', 'First name', 'given-name', 32, true)}
      {field('last', 'Last name', 'family-name', 100, true)}
      <details>
        <summary className="join-check">Optional: photo and location</summary>
        <div className="join-actions">
          <label className="join-field">Profile photo
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} />
          </label>
          {field('city', 'City', 'address-level2', 100)}
          {field('state', 'State', 'address-level1', 50)}
          {field('zip', 'ZIP code', 'postal-code', 12)}
        </div>
      </details>
      <button type="submit" className="join-button join-button--primary" disabled={busy}>{busy ? 'Please wait...' : submitLabel}</button>
      {error && <p className="join-error" role="alert">{error}</p>}
    </form>
  );
}
