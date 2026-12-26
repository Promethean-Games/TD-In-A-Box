import { supabase } from '@/lib/supabase';

export type AccountRole = 'TD' | 'VISITOR' | 'VENUE_MANAGER' | 'VENUE';

export interface AdminVisitor {
  user_id: string;
  first_name: string;
  last_name: string;
  email: string;
  status: string;
  created_at: string;
  last_sign_in: string | null;
  is_director: boolean;
  is_venue_manager: boolean;
  comment_count: number;
}

export async function listVisitors(page: number, search: string, role: string, descending: boolean, userId?: string): Promise<{ rows: AdminVisitor[]; total: number }> {
  if (!supabase) throw new Error('Supabase is not configured for the administration portal.');
  const { data, error } = await supabase.rpc('admin_list_visitors', {
    p_page: page, p_search: search, p_role: role, p_desc: descending, p_user_id: userId ?? null
  });
  if (error) throw new Error(`Unable to load visitors: ${error.message}`);
  if (!data || !Array.isArray(data.rows) || typeof data.total !== 'number') {
    throw new Error('Invalid visitor directory response.');
  }
  return data as { rows: AdminVisitor[]; total: number };
}
