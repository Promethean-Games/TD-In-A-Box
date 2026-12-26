import { supabase } from '@/lib/supabase';
import type { SubscriptionTier } from '@/lib/subscription';

export interface AdminDirector {
  id: string;
  name: string;
  email: string;
  username: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
  tier: string;
  complimentaryTier: SubscriptionTier;
  paidTier: SubscriptionTier | null;
  billingReady: boolean;
  isVisitor: boolean;
}

type DirectorRow = Omit<AdminDirector, 'complimentaryTier' | 'paidTier' | 'billingReady' | 'isVisitor'>;
interface DirectorTierDetails {
  user_id: string;
  complimentary_tier: SubscriptionTier;
  paid_tier: SubscriptionTier | null;
  billing_ready: boolean;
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
  const rows = (data ?? []) as DirectorRow[];
  if (rows.length === 0) return { rows: [], total: count ?? 0 };
  const { data: details, error: detailError } = await client().rpc('admin_director_tier_details', {
    p_user_ids: rows.map((row) => row.id)
  });
  if (detailError) throw new Error(`Unable to load director access tiers: ${detailError.message}`);
  const { data: roles, error: roleError } = await client().rpc('admin_account_roles', {
    p_user_ids: rows.map((row) => row.id)
  });
  if (roleError) throw new Error(`Unable to load director account roles: ${roleError.message}`);
  if (!Array.isArray(roles)) throw new Error('Invalid director account roles response.');
  const rolesById = new Map((roles as Array<{ user_id: string; is_visitor: boolean }>).map((role) => [role.user_id, role]));
  const byId = new Map(((details ?? []) as DirectorTierDetails[]).map((detail) => [detail.user_id, detail]));
  return {
    rows: rows.map((row) => {
      const detail = byId.get(row.id);
      if (!detail) throw new Error('Unable to verify director access tiers. Refresh and try again.');
      const role = rolesById.get(row.id);
      if (!role) throw new Error('Unable to verify director account roles. Refresh and try again.');
      return { ...row, complimentaryTier: detail.complimentary_tier, paidTier: detail.paid_tier, billingReady: detail.billing_ready, isVisitor: role.is_visitor };
    }),
    total: count ?? 0
  };
}

export async function setDirectorComplimentaryTier(director: AdminDirector, tier: SubscriptionTier): Promise<string> {
  if (!director.billingReady || !director.paidTier) throw new Error('Billing must be synchronized before changing access.');
  const { data, error } = await client().rpc('admin_set_director_complimentary_tier', {
    p_user_id: director.id, p_tier: tier,
    p_expected_tier: director.complimentaryTier, p_expected_paid_tier: director.paidTier
  });
  if (error) throw new Error(`Unable to change director access: ${error.message}`);
  if (typeof data !== 'string') throw new Error('Unable to verify the updated tier. Refresh before trying again.');
  return data;
}

export async function reconcileDirectorBilling(id: string): Promise<void> {
  const { data, error } = await client().functions.invoke('admin-reconcile-director', { body: { userId: id } });
  if (error) {
    if (error.context instanceof Response) {
      const details: unknown = await error.context.json().catch(() => null);
      if (details && typeof details === 'object' && 'error' in details && typeof details.error === 'string') {
        throw new Error(details.error);
      }
    }
    throw new Error('Unable to synchronize director billing.');
  }
  if (!data || data.result !== 'applied') throw new Error('Billing synchronization did not complete.');
}

export async function sendDirectorPasswordReset(id: string): Promise<string> {
  const { data, error } = await client().functions.invoke('admin-director-password-reset', { body: { userId: id } });
  if (error) {
    if (error.context instanceof Response) {
      const details: unknown = await error.context.json().catch(() => null);
      if (details && typeof details === 'object' && 'error' in details && typeof details.error === 'string') {
        throw new Error(details.error);
      }
    }
    throw new Error('Unable to contact the password reset service.');
  }
  if (!data || data.success !== true || typeof data.email !== 'string') {
    throw new Error('Password reset email was not confirmed as sent.');
  }
  return data.email;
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
