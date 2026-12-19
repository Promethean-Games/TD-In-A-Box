import { supabase } from '@/lib/supabase';

export interface AdminDirector {
  id: string;
  name: string;
  email: string;
  username: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
  tier: string;
}

function client() {
  if (!supabase) throw new Error('Supabase is not configured for the administration portal.');
  return supabase;
}

export async function listDirectors(page: number, search: string): Promise<{ rows: AdminDirector[]; total: number }> {
  let query = client().from('profiles').select('id,name,email,username,status,tier', { count: 'exact' })
    .eq('role', 'TD').order('name').order('id').range(page * 25, page * 25 + 24);
  if (search.trim()) query = query.ilike('name', `%${search.trim()}%`);
  const { data, error, count } = await query;
  if (error) throw new Error(`Unable to load directors: ${error.message}`);
  return { rows: (data ?? []) as AdminDirector[], total: count ?? 0 };
}

export async function updateDirector(id: string, name: string, username: string | null, status: 'ACTIVE' | 'INACTIVE'): Promise<void> {
  const { error } = await client().rpc('admin_update_director', { p_user_id: id, p_name: name, p_username: username, p_status: status });
  if (error) throw new Error(`Unable to update director: ${error.message}`);
}

export async function inviteDirector(name: string, email: string, username: string): Promise<string> {
  const { data, error } = await client().functions.invoke('invite-director', { body: { name, email, username } });
  if (error) {
    if (error.context instanceof Response) {
      const details: unknown = await error.context.json().catch(() => null);
      if (details && typeof details === 'object' && 'error' in details && typeof details.error === 'string') {
        throw new Error(details.error);
      }
    }
    throw new Error('Unable to contact the invitation service. Check the directory before retrying.');
  }
  if (data && typeof data.warning === 'string') return data.warning;
  if (!data || data.success !== true) throw new Error('Invitation result was unclear. Check the directory before retrying.');
  return 'Invitation sent. The director can choose a password from the email.';
}
