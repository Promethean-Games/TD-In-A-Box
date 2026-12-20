import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadTdtvBracket } from './tdtvBracket';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

describe('public bracket service', () => {
  beforeEach(() => rpc.mockReset());

  it('loads the broadcast projection and supports legacy single-elimination stages', async () => {
    rpc.mockResolvedValue({ data: {
      name: 'Open', bracketGenerated: true, players: [{ id: 'a', displayName: 'Alice' }],
      matches: [{ id: 'm', stage: null, round: 1, slot: 0, entrants: ['a'], winnerId: 'a', state: 'BYE', score: null }]
    }, error: null });
    const result = await loadTdtvBracket('broadcast');
    expect(rpc).toHaveBeenCalledWith('get_tdtv_public_bracket', { p_broadcast_id: 'broadcast' });
    expect(result?.matches[0].stage).toBe('SINGLE');
  });

  it('reports server and malformed response errors', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Unavailable' } });
    await expect(loadTdtvBracket('broadcast')).rejects.toThrow('Unavailable');
    rpc.mockResolvedValueOnce({ data: { name: 'Open', bracketGenerated: true, players: [], matches: [{}] }, error: null });
    await expect(loadTdtvBracket('broadcast')).rejects.toThrow('invalid match');
  });

  it('returns null when no published bracket is available', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(loadTdtvBracket('broadcast')).resolves.toBeNull();
  });
});
