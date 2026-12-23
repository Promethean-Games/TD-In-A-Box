// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeStandaloneScore, confirmStandaloneWinner, overrideStandaloneBreaker, undoStandaloneScore, type StandaloneMatchDetails } from '@/lib/standaloneMatch';
import type { StandaloneMatchCommand, StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import StandaloneMatchSetup from './StandaloneMatchSetup';
import StandaloneMatchManage from './StandaloneMatchManage';

const mocks = vi.hoisted(() => ({
  create: vi.fn(), get: vi.fn(), mutate: vi.fn(), end: vi.fn(), refreshBroadcasts: vi.fn(),
  getBroadcast: vi.fn(), subscribe: vi.fn(), heartbeat: vi.fn(), clearStream: vi.fn(),
  host: { relay: null as null | { broadcastId: string; relaySessionId: string; stop: ReturnType<typeof vi.fn> }, stream: null as null | { getTracks: () => { stop: ReturnType<typeof vi.fn> }[] } }
}));
vi.mock('@/lib/standaloneMatchApi', () => ({
  createStandaloneMatch: mocks.create, getStandaloneMatch: mocks.get, mutateStandaloneMatch: mocks.mutate,
  endStandaloneBroadcast: mocks.end
}));
vi.mock('@/lib/tournamentSync', () => ({ saveStandaloneTournamentSnapshot: mocks.create }));
vi.mock('@/lib/broadcastDirectory', () => ({
  refreshOwnedTdtvBroadcasts: mocks.refreshBroadcasts, getOwnedTdtvBroadcastByTournamentId: mocks.getBroadcast,
  subscribeToTdtvBroadcastDirectory: mocks.subscribe, setTdtvBroadcastHeartbeatChannel: mocks.heartbeat,
  endTdtvBroadcast: mocks.end
}));
vi.mock('@/lib/broadcast', () => ({ clearPublishedBroadcastLiveStream: mocks.clearStream }));
vi.mock('@/lib/broadcastHostSession', () => ({ broadcastHostSession: mocks.host }));
vi.mock('@/lib/tournamentCameraPresence', () => ({ stopTournamentCameraPresence: vi.fn(), updateTournamentCameraPresence: vi.fn() }));

const details: StandaloneMatchDetails = {
  title: '', venue: 'Hall', city: 'Austin', state: 'TX', scheduledStart: '2027-01-01T18:00:00Z',
  gameType: '9-Ball', payout: '$500', displayPayout: false, breakFormat: 'ALTERNATE', openingBreaker: 1,
  players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 2 }, { name: 'Bob', comment: '', raceTo: 3 }]
};
const fixture = (): StoredStandaloneMatch => ({
  tournamentId: 'match-1', details: structuredClone(details), status: 'SCHEDULED', version: 1,
  score: { scores: [0, 0], breaker: 1, breakerRevision: 0, winner: null, history: [] }
});
let server: StoredStandaloneMatch;

function Location() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}
function open(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/match/new" element={<StandaloneMatchSetup />} />
    <Route path="/match/:id/edit" element={<StandaloneMatchSetup />} />
    <Route path="/match/:id" element={<StandaloneMatchManage />} />
    <Route path="/tournament/:id" element={<div>Tournament preparation</div>} />
    <Route path="/" element={<div>Dashboard</div>} />
  </Routes><Location /></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  server = fixture();
  mocks.get.mockImplementation(async () => structuredClone(server));
  mocks.create.mockImplementation(async (snapshot: import('@/lib/tournament').Tournament) =>
    ({ status: 'saved', revision: 1, snapshot, deleted: false }));
  mocks.mutate.mockImplementation(async (_id: string, _request: string, version: number, command: StandaloneMatchCommand) => {
    if (version !== server.version) throw new Error('Match changed elsewhere');
    let score = server.score;
    if (command.action === 'SCORE') score = changeStandaloneScore(server.details, score, command.player, command.delta);
    if (command.action === 'BREAKER') score = overrideStandaloneBreaker(score, command.player);
    if (command.action === 'UNDO') score = undoStandaloneScore(score);
    if (command.action === 'CONFIRM_WINNER') score = confirmStandaloneWinner(server.details, score);
    server = { ...server, details: command.action === 'EDIT' ? command.details : server.details, score,
      version: server.version + 1, status: command.action === 'CONFIRM_WINNER' ? 'COMPLETED' : command.action === 'SCORE' ? 'IN_PROGRESS' : server.status };
    return structuredClone(server);
  });
  mocks.refreshBroadcasts.mockResolvedValue([]);
  mocks.getBroadcast.mockReturnValue(null);
  mocks.subscribe.mockReturnValue(() => {});
  mocks.host.relay = null;
  mocks.host.stream = null;
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(cleanup);

describe('standalone match director workflow', () => {
  it('creates manual players with independent races, optional comments, break format and opening breaker', async () => {
    const user = userEvent.setup();
    open('/match/new');
    await user.type(screen.getByLabelText('Venue'), 'Hall');
    const names = screen.getAllByLabelText('Name');
    await user.type(names[0], 'Alice');
    await user.type(names[1], 'Bob');
    await user.type(screen.getAllByLabelText('Comment (optional)')[0], 'Fargo 503');
    await user.click(screen.getByLabelText('Increase player 1 race'));
    await user.click(screen.getByLabelText('Decrease player 2 race'));
    await user.click(screen.getByLabelText('Winner Breaks'));
    await user.click(screen.getByLabelText('Bob'));
    expect(screen.getByText(/Alice \(Fargo 503\) — Race to 6/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save Match' }));
    await screen.findByText('Dashboard');
    expect(mocks.create).toHaveBeenCalledTimes(1);
    const snapshot = mocks.create.mock.calls[0][0];
    expect(mocks.create.mock.calls[0][1]).toBe(0);
    expect(snapshot).toMatchObject({
      eventType: 'STANDALONE_MATCH', format: 'SINGLE_ELIMINATION', tableCount: 1,
      players: [expect.objectContaining({ displayName: 'Alice', identityMode: 'LOCAL_ONLY' }), expect.objectContaining({ displayName: 'Bob', identityMode: 'LOCAL_ONLY' })],
      matches: [expect.objectContaining({ round: 1 })]
    });
    expect(snapshot.tableAssignments).toEqual({ '1': snapshot.matches[0].id });
    expect(JSON.stringify(snapshot)).not.toContain('Fargo 503');
    expect(mocks.create.mock.calls[0][2]).toMatchObject({
      venue: 'Hall', breakFormat: 'WINNER', openingBreaker: 1,
      players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 6 }, { name: 'Bob', comment: '', raceTo: 4 }]
    });
  });

  it('edits a scheduled match through the versioned API', async () => {
    const user = userEvent.setup();
    open('/match/match-1/edit');
    const venue = await screen.findByLabelText('Venue');
    await user.clear(venue);
    await user.type(venue, 'New Hall');
    await user.click(screen.getByRole('button', { name: 'Save Match' }));
    await screen.findByText('Dashboard');
    expect(mocks.mutate).toHaveBeenCalledWith('match-1', expect.any(String), 1,
      expect.objectContaining({ action: 'EDIT', details: expect.objectContaining({ venue: 'New Hall' }) }));
  });

  it('prevents duplicate submissions and retains the request identity for network retry', async () => {
    let reject!: (reason: Error) => void;
    mocks.create.mockImplementationOnce(() => new Promise((_resolve, rejectPromise) => { reject = rejectPromise; }));
    const user = userEvent.setup();
    open('/match/new');
    await user.type(screen.getByLabelText('Venue'), 'Hall');
    const names = screen.getAllByLabelText('Name');
    await user.type(names[0], 'Alice');
    await user.type(names[1], 'Bob');
    const save = screen.getByRole('button', { name: 'Save Match' });
    await user.dblClick(save);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    reject(new Error('Network failed'));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Retry Save' }));
    await screen.findByText('Dashboard');
    expect(mocks.create.mock.calls[1]).toEqual(mocks.create.mock.calls[0]);
  });

  it('enforces race limits and hands a saved match to preparation without claiming it is live', async () => {
    const user = userEvent.setup();
    open('/match/new');
    await user.type(screen.getByLabelText('Venue'), 'Hall');
    const names = screen.getAllByLabelText('Name');
    await user.type(names[0], 'Alice');
    await user.type(names[1], 'Bob');
    for (let i = 0; i < 7; i++) await user.click(screen.getByLabelText('Increase player 1 race'));
    for (let i = 0; i < 5; i++) await user.click(screen.getByLabelText('Decrease player 2 race'));
    expect(screen.getByLabelText('Increase player 1 race').hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText('Decrease player 2 race').hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Start Broadcast' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('&prepare=1'));
    expect(await screen.findByText('Tournament preparation')).toBeTruthy();
  });

  it('scores, changes breaker, undoes, confirms a winner and preserves the live broadcast', async () => {
    const publication = { channelId: 'ch', broadcastId: 'broadcast', relaySessionId: 'relay', status: 'LIVE' };
    const stopRelay = vi.fn().mockResolvedValue(undefined);
    const stopTrack = vi.fn();
    mocks.host.relay = { broadcastId: 'broadcast', relaySessionId: 'relay', stop: stopRelay };
    mocks.host.stream = { getTracks: () => [{ stop: stopTrack }] };
    mocks.getBroadcast.mockReturnValue(publication);
    mocks.end.mockResolvedValue({ ...publication, status: 'ENDED' });
    const user = userEvent.setup();
    open('/match/match-1');
    await screen.findByText('Alice');
    const alice = screen.getByLabelText('Alice score 0').parentElement!;
    const bob = screen.getByLabelText('Bob score 0').parentElement!;
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    await screen.findByLabelText('Alice score 1');
    expect(within(alice).getByText(/Current breaker/)).toBeTruthy();
    await user.click(within(bob).getByRole('button', { name: 'Set breaker' }));
    await waitFor(() => expect(within(bob).getByText(/Current breaker/)).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'Undo last score' }));
    await screen.findByLabelText('Alice score 0');
    expect(within(bob).getByText(/Current breaker/)).toBeTruthy();
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    await screen.findByLabelText('Alice score 1');
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm Winner' });
    expect(within(dialog).getByText('Alice wins 2–0.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Return to Scoring' }));
    await user.click(within(alice).getByRole('button', { name: '− Remove rack' }));
    await screen.findByLabelText('Alice score 1');
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    const finalDialog = await screen.findByRole('dialog', { name: 'Confirm Winner' });
    await user.click(within(finalDialog).getByRole('button', { name: 'Confirm Winner' }));
    await screen.findByText(/MATCH · FINAL/);
    expect(screen.getByText('Winner')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '+ Add rack' })).toBeNull();
    expect(mocks.end).not.toHaveBeenCalled();
    expect(stopRelay).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'End Broadcast' }));
    const endDialog = screen.getByRole('dialog', { name: 'End Broadcast?' });
    await user.click(within(endDialog).getByRole('button', { name: 'End Broadcast' }));
    await waitFor(() => expect(mocks.end).toHaveBeenCalledWith('ch', 'broadcast'));
    await waitFor(() => expect(stopRelay).toHaveBeenCalledOnce());
    expect(stopTrack).toHaveBeenCalledOnce();
  });

  it('refreshes authoritative state after a stale update and reports the conflict', async () => {
    const user = userEvent.setup();
    open('/match/match-1');
    await screen.findByText('Alice');
    server = { ...server, version: 2, score: { ...server.score, scores: [0, 1] } };
    await user.click(within(screen.getByLabelText('Alice score 0').parentElement!).getByRole('button', { name: '+ Add rack' }));
    expect((await screen.findByRole('alert')).textContent).toContain('changed elsewhere');
    expect(screen.getByLabelText('Bob score 1')).toBeTruthy();
  });

  it('retries failed scoring with the same idempotency key and does not lose the action', async () => {
    const user = userEvent.setup();
    mocks.mutate.mockRejectedValueOnce(new Error('Network failed'));
    open('/match/match-1');
    await screen.findByText('Alice');
    await user.click(within(screen.getByLabelText('Alice score 0').parentElement!).getByRole('button', { name: '+ Add rack' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Network failed');
    await user.click(screen.getByRole('button', { name: 'Retry Last Action' }));
    await screen.findByLabelText('Alice score 1');
    expect(mocks.mutate.mock.calls[1]).toEqual(mocks.mutate.mock.calls[0]);
  });

  it('reports unauthorized access and recovers current state on refresh', async () => {
    mocks.get.mockRejectedValueOnce(new Error('Match not found for the signed-in director.'));
    const first = open('/match/match-1');
    expect((await screen.findByRole('alert')).textContent).toContain('not found');
    first.unmount();
    server = { ...server, status: 'IN_PROGRESS', score: { ...server.score, scores: [1, 0] } };
    open('/match/match-1');
    expect(await screen.findByLabelText('Alice score 1')).toBeTruthy();
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(3));
  });
});
