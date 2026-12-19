import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  rpc: vi.fn(),
  from: vi.fn(),
  getSession: vi.fn()
}));

vi.mock('./auth', () => ({
  getCurrentUser: () => ({ id: mocks.userId, role: 'TD', status: 'ACTIVE' }),
  canAccessDirectorPortal: (user: { id: string }) => user.id !== 'guest-user'
}));

vi.mock('./supabase', () => ({
  isSupabaseConfigured: true,
  supabase: { rpc: mocks.rpc, from: mocks.from, auth: { getSession: mocks.getSession } }
}));

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
  clear() { this.values.clear(); }
}

type Snapshot = import('./tournament').Tournament;
type Remote = { id: string; sync_revision: number; sync_snapshot: Snapshot; sync_deleted_at: string | null };
const storage = new MemoryStorage();
let tournament: typeof import('./tournament');
let sync: typeof import('./tournamentSync');
let remote: Map<string, Remote>;

beforeAll(async () => {
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { localStorage: storage });
  tournament = await import('./tournament');
  sync = await import('./tournamentSync');
});

beforeEach(() => {
  vi.clearAllMocks();
  storage.clear();
  tournament.db.refreshFromStorage();
  mocks.userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  remote = new Map();
  mocks.getSession.mockImplementation(async () => ({ data: { session: { user: { id: mocks.userId } } }, error: null }));
  mocks.from.mockImplementation(() => {
    const query = {
      select: () => query,
      eq: () => query,
      not: () => query,
      order: () => query,
      limit: () => query,
      gt: () => query,
      then: (resolve: (value: unknown) => void) => resolve({ data: Array.from(remote.values()), error: null })
    };
    return query;
  });
  mocks.rpc.mockImplementation(async (_name, args) => {
    const existing = remote.get(args.p_id);
    if (existing && existing.sync_revision !== args.p_expected_revision) {
      return { data: {
        status: 'conflict', revision: existing.sync_revision, snapshot: existing.sync_snapshot,
        deleted: Boolean(existing.sync_deleted_at)
      }, error: null };
    }
    if (!existing && args.p_delete) return { data: { status: 'saved', revision: 0 }, error: null };
    const revision = (existing?.sync_revision ?? 0) + 1;
    remote.set(args.p_id, {
      id: args.p_id, sync_revision: revision, sync_snapshot: structuredClone(args.p_snapshot),
      sync_deleted_at: args.p_delete ? 'deleted' : null
    });
    return { data: { status: 'saved', revision }, error: null };
  });
});

describe('shared tournament synchronization', () => {
  it('uploads new records and later edits while keeping pre-existing local records local', async () => {
    storage.setItem('tdiab_tournaments', JSON.stringify([{ id: 'legacy', name: 'Old' }]));
    tournament.db.refreshFromStorage();
    const created = tournament.db.create('New event', 'SINGLE_ELIMINATION');
    await sync.syncTournaments();
    expect(sync.getTournamentSyncStatus().error).toBeNull();
    expect(remote.size).toBe(1);
    expect(remote.get(created.id)?.sync_snapshot.name).toBe('New event');
    expect(remote.get(created.id)?.sync_snapshot.sync).toBeUndefined();
    expect(tournament.db.getById(created.id)?.sync?.dirty).toBe(false);
    tournament.db.update({ ...created, name: 'Updated' });
    await sync.syncTournaments();
    expect(sync.getTournamentSyncStatus().error).toBeNull();
    expect(remote.get(created.id)?.sync_snapshot.name).toBe('Updated');
    expect(tournament.db.getById(created.id)?.sync?.revision).toBe(2);
  });

  it('retains failed uploads locally and retries them', async () => {
    const created = tournament.db.create('Offline', 'SINGLE_ELIMINATION');
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Network unavailable' } });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await sync.syncTournaments();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    expect(sync.getTournamentSyncStatus().error).toContain('Network unavailable');
    expect(tournament.db.getById(created.id)?.sync?.dirty).toBe(true);
    await sync.syncTournaments();
    expect(remote.has(created.id)).toBe(true);
    expect(tournament.db.getById(created.id)?.sync?.dirty).toBe(false);
  });

  it('restores a full server snapshot on another device and observes its deletion', async () => {
    const created = tournament.db.create('Device one', 'SINGLE_ELIMINATION');
    const withPlayer = tournament.TournamentEngine.addPlayer(created, 'A player');
    await sync.syncTournaments();
    storage.clear();
    tournament.db.refreshFromStorage();
    await sync.syncTournaments();
    expect(tournament.db.getById(created.id)?.players).toEqual(withPlayer.players);
    expect(tournament.db.getById(created.id)?.sync?.dirty).toBe(false);
    const server = remote.get(created.id)!;
    server.sync_revision += 1;
    server.sync_deleted_at = 'deleted';
    await sync.syncTournaments();
    expect(tournament.db.getById(created.id)).toBeUndefined();
  });

  it('accepts a retried upload whose response was lost without a false conflict', async () => {
    const created = tournament.db.create('Lost acknowledgement', 'SINGLE_ELIMINATION');
    const save = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementationOnce(async (...args) => {
      await save(...args);
      return { data: null, error: { message: 'Connection lost' } };
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await sync.syncTournaments();
    log.mockRestore();
    expect(tournament.db.getById(created.id)?.sync?.dirty).toBe(true);
    await sync.syncTournaments();
    expect(tournament.db.getById(created.id)?.sync?.conflict).toBeUndefined();
    expect(tournament.db.getById(created.id)?.sync?.dirty).toBe(false);
  });

  it('preserves both copies on conflict and lets the director choose either copy', async () => {
    const created = tournament.db.create('Original', 'SINGLE_ELIMINATION');
    await sync.syncTournaments();
    tournament.db.update({ ...created, name: 'Local edit' });
    const server = remote.get(created.id)!;
    server.sync_snapshot.name = 'Remote edit';
    server.sync_revision += 1;
    await sync.syncTournaments();
    expect(tournament.db.getById(created.id)?.name).toBe('Local edit');
    expect(tournament.db.getById(created.id)?.sync?.conflict?.snapshot?.name).toBe('Remote edit');
    sync.resolveTournamentConflict(created.id, 'server');
    expect(tournament.db.getById(created.id)?.name).toBe('Remote edit');
    tournament.db.update({ ...tournament.db.getById(created.id)!, name: 'Second local edit' });
    server.sync_snapshot.name = 'Second remote edit';
    server.sync_revision += 1;
    await sync.syncTournaments();
    sync.resolveTournamentConflict(created.id, 'local');
    await sync.syncTournaments();
    expect(remote.get(created.id)?.sync_snapshot.name).toBe('Second local edit');
  });

  it('propagates deletions and isolates records from other accounts', async () => {
    const owner = mocks.userId;
    const created = tournament.db.create('Private event', 'SINGLE_ELIMINATION');
    await sync.syncTournaments();
    mocks.userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    expect(tournament.db.getById(created.id)).toBeUndefined();
    expect(tournament.db.getAll().some((entry) => entry.id === created.id)).toBe(false);
    expect(() => tournament.db.update(created)).toThrow('not available');
    mocks.userId = owner;
    tournament.db.delete(created.id);
    expect(tournament.db.getById(created.id)).toBeUndefined();
    await sync.syncTournaments();
    expect(remote.get(created.id)?.sync_deleted_at).toBe('deleted');
    expect(tournament.db.getSyncRecords(owner)).toHaveLength(0);
  });

  it('keeps edits made during an in-flight upload pending', async () => {
    const created = tournament.db.create('Initial', 'SINGLE_ELIMINATION');
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const save = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementationOnce(async (...args) => { await wait; return save(...args); });
    const running = sync.syncTournaments();
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
    tournament.db.update({ ...created, name: 'Edited while uploading' });
    release();
    await running;
    expect(tournament.db.getById(created.id)?.sync?.dirty).toBe(true);
    await sync.syncTournaments();
    expect(remote.get(created.id)?.sync_snapshot.name).toBe('Edited while uploading');
  });
});
