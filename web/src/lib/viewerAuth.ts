import { FunctionsHttpError } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { signInWithEmail } from '@/lib/auth';

export interface ViewerRegistration {
  firstName: string;
  lastName: string;
  location: string;
  email: string;
  password: string;
}

export async function registerViewer(details: ViewerRegistration): Promise<void> {
  if (!isSupabaseConfigured || !supabase) throw new Error('Viewer authentication is not configured.');
  const { error } = await supabase.functions.invoke('viewer-signup', { body: details });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const body: unknown = await error.context.json().catch(() => null);
      if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
        throw new Error(body.error);
      }
    }
    throw new Error('Unable to create your viewer profile. Please try again.');
  }
  try {
    await signInWithEmail(details.email, details.password);
  } catch {
    throw new Error('Your viewer profile was created, but automatic sign-in failed. Please sign in with your email and password.');
  }
}
