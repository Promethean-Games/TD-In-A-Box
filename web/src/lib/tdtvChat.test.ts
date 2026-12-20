import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  closeTdtvChat,
  loadTdtvChat,
  postTdtvChatMessage,
  subscribeToTdtvChat
} from '@/lib/tdtvChat';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  channel: vi.fn(),
  removeChannel: vi.fn()
}));

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: mocks
}));

const storedComment = {
  id: '00000000-0000-4000-8000-000000000001',
  tournament_id: 'tournament-1',
  display_name: 'Viewer',
  body: 'Great match',
  created_at: '2026-12-16T10:00:00.000Z'
};

type CommentQuery = {
  select: (columns: string) => CommentQuery;
  eq: (column: string, value: string) => CommentQuery;
  order: (column: string, options: { ascending: boolean }) => CommentQuery;
  limit: (count: number) => Promise<{ data: typeof storedComment[]; error: null }>;
  maybeSingle: () => Promise<{ data: { closed_at: string } | null; error: null }>;
};

type MockRealtimeChannel = {
  on: (
    type: string,
    filter: Record<string, unknown>,
    handler: (payload: { new: Record<string, unknown> }) => void
  ) => MockRealtimeChannel;
  subscribe: (handler: (status: string) => void) => MockRealtimeChannel;
};

describe('persistent TDTV comments', () => {
  let postgresHandlers: Array<(payload: { new: Record<string, unknown> }) => void>;
  let subscriptionStatus: ((status: string) => void) | null;
  let realtimeChannel: MockRealtimeChannel;

  beforeEach(() => {
    vi.clearAllMocks();
    postgresHandlers = [];
    subscriptionStatus = null;
    realtimeChannel = {
      on: vi.fn((
        _type: string,
        _filter: Record<string, unknown>,
        handler: (payload: { new: Record<string, unknown> }) => void
      ): MockRealtimeChannel => {
        postgresHandlers.push(handler);
        return realtimeChannel;
      }),
      subscribe: vi.fn((handler: (status: string) => void): MockRealtimeChannel => {
        subscriptionStatus = handler;
        return realtimeChannel;
      })
    };
    mocks.channel.mockReturnValue(realtimeChannel);
    mocks.removeChannel.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not hydrate messages from a closed room', async () => {
    mocks.from.mockImplementation((_table: string) => {
      const query: CommentQuery = {
        select: vi.fn((_columns: string): CommentQuery => query),
        eq: vi.fn((_column: string, _value: string): CommentQuery => query),
        order: vi.fn((_column: string, _options: { ascending: boolean }): CommentQuery => query),
        limit: vi.fn(async (_count: number) => ({ data: [storedComment], error: null })),
        maybeSingle: vi.fn(async () => ({ data: { closed_at: '2026-12-16T11:00:00.000Z' }, error: null }))
      };
      return query;
    });

    await expect(loadTdtvChat('tournament-1')).resolves.toEqual({
      messages: [],
      ended: true
    });
    expect(mocks.from).toHaveBeenCalledWith('tdtv_comments');
    expect(mocks.from).toHaveBeenCalledWith('tdtv_comment_rooms');
  });

  it('hydrates live comments only for the requested broadcast', async () => {
    const filters: Array<[string, string, string]> = [];
    mocks.from.mockImplementation((table: string) => {
      const query: CommentQuery = {
        select: vi.fn((_columns: string): CommentQuery => query),
        eq: vi.fn((column: string, value: string): CommentQuery => {
          filters.push([table, column, value]);
          return query;
        }),
        order: vi.fn((_column: string, _options: { ascending: boolean }): CommentQuery => query),
        limit: vi.fn(async (_count: number) => ({ data: [storedComment], error: null })),
        maybeSingle: vi.fn(async () => ({ data: null, error: null }))
      };
      return query;
    });

    const chat = await loadTdtvChat('broadcast-1');
    expect(chat.ended).toBe(false);
    expect(chat.messages).toHaveLength(1);
    expect(filters).toEqual([
      ['tdtv_comments', 'tournament_id', 'broadcast-1'],
      ['tdtv_comment_rooms', 'tournament_id', 'broadcast-1']
    ]);
  });

  it('persists comments through the validating RPC and uses its server timestamp', async () => {
    mocks.rpc.mockResolvedValue({ data: [storedComment], error: null });
    const message = await postTdtvChatMessage('tournament-1', {
      id: storedComment.id,
      name: 'Viewer',
      text: 'Great match'
    });

    expect(mocks.rpc).toHaveBeenCalledWith('post_tdtv_comment', {
      p_message_id: storedComment.id,
      p_tournament_id: 'tournament-1',
      p_display_name: 'Viewer',
      p_body: 'Great match'
    });
    expect(message.sentAt).toBe(new Date(storedComment.created_at).getTime());
  });

  it('delivers persisted inserts and durable room closure events in realtime', () => {
    const onMessage = vi.fn();
    const onEnded = vi.fn();
    const onStatus = vi.fn();
    subscribeToTdtvChat('tournament-1', onMessage, onEnded, onStatus);
    subscriptionStatus?.('SUBSCRIBED');

    postgresHandlers[0]({ new: storedComment });
    postgresHandlers[1]({ new: { tournament_id: 'tournament-1', closed_at: null } });
    postgresHandlers[2]({ new: { tournament_id: 'tournament-1', closed_at: '2026-12-16T11:00:00.000Z' } });

    expect(onStatus).toHaveBeenCalledWith('SUBSCRIBED');
    expect(onMessage).toHaveBeenCalledWith({
      id: storedComment.id,
      name: 'Viewer',
      text: 'Great match',
      sentAt: new Date(storedComment.created_at).getTime()
    });
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it('requires the server-authorized close RPC and surfaces access denials', async () => {
    mocks.rpc.mockResolvedValue({ error: { message: 'not authorized' } });
    await expect(closeTdtvChat('tournament-1')).rejects.toThrow('not authorized');
    expect(mocks.rpc).toHaveBeenCalledWith('close_tdtv_comment_room', {
      p_tournament_id: 'tournament-1'
    });
  });

  it('keeps public access read-only and scopes live comments to broadcast records', () => {
    const migrationPath = fileURLToPath(new URL('../../../supabase/migrations/20261216000000_tdtv_persistent_comments.sql', import.meta.url));
    const migration = readFileSync(migrationPath, 'utf8');
    const liveMigrationPath = fileURLToPath(new URL('../../../supabase/migrations/20261220110000_tdtv_live_comments.sql', import.meta.url));
    const liveMigration = readFileSync(liveMigrationPath, 'utf8');

    expect(migration).toMatch(/enable row level security/i);
    expect(migration).toMatch(/grant select on public\.tdtv_comments to anon, authenticated/i);
    expect(migration).toMatch(/revoke execute on function public\.post_tdtv_comment[\s\S]+from anon/i);
    expect(migration).toMatch(/grant execute on function public\.post_tdtv_comment[\s\S]+to authenticated/i);
    expect(migration).toMatch(/revoke all on function public\.close_tdtv_comment_room[\s\S]+from public, anon/i);
    expect(migration).toMatch(/grant execute on function public\.close_tdtv_comment_room\(text\) to authenticated/i);
    expect(liveMigration).toMatch(/public\.tdtv_comment_broadcast_is_live\(tournament_id\)/i);
    expect(liveMigration).toMatch(/b\.broadcast_id::text = p_tournament_id and b\.status = 'LIVE'/i);
    expect(liveMigration).toMatch(/b\.owner_id = auth\.uid\(\) and b\.tournament_id = p_tournament_id/i);
  });
});
