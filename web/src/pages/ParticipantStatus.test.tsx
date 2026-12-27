// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ParticipantStatus from './ParticipantStatus';
import { acknowledgeParticipantStatus, getParticipantStatus, type ParticipantStatus as Status } from '@/lib/participantStatus';

vi.mock('@/lib/participantStatus', () => ({
  acknowledgeParticipantStatus: vi.fn(),
  getParticipantStatus: vi.fn(),
  participantRaceTo: () => 3
}));

const initial: Status = {
  tournamentName: 'Open tournament', playerName: 'Alice', venue: 'Test venue', game: '9 Ball',
  status: 'ACTIVE', match: { id: 'm1', state: 'READY', table: '1', opponent: 'Bob' }
};

describe('participant status', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/participant-status#private-token');
    vi.mocked(getParticipantStatus).mockResolvedValue(initial);
    vi.mocked(acknowledgeParticipantStatus).mockResolvedValue();
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('displays the current assignment and sends a scoped acknowledgment', async () => {
    render(<ParticipantStatus />);
    expect(await screen.findByText('Table: 1')).toBeTruthy();
    expect(screen.getByText('Match status: Ready')).toBeTruthy();
    expect(screen.getByText('Race to 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "I'm On My Way" }));
    await waitFor(() => expect(acknowledgeParticipantStatus).toHaveBeenCalledWith('private-token', 'm1', '1'));
    expect(await screen.findByText('Your director has been notified.')).toBeTruthy();
  });

  it('shows current reassignment and completion updates while the page is open', async () => {
    vi.useFakeTimers();
    await act(async () => { render(<ParticipantStatus />); });
    expect(screen.getByText('Table: 1')).toBeTruthy();
    vi.mocked(getParticipantStatus).mockResolvedValue({ ...initial, match: { ...initial.match!, table: '5' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(screen.getByText('Current assignment: table 5 against Bob.')).toBeTruthy();
    expect(screen.getByText('Table: 5')).toBeTruthy();
    vi.mocked(getParticipantStatus).mockResolvedValue({ ...initial, status: 'COMPLETED', match: null });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(screen.queryByText('Table: 5')).toBeNull();
    expect(screen.getAllByText('This tournament is complete.')).toHaveLength(2);
  });

  it('clears stale information when the private link cannot be read', async () => {
    vi.useFakeTimers();
    await act(async () => { render(<ParticipantStatus />); });
    expect(screen.getByText('Table: 1')).toBeTruthy();
    vi.mocked(getParticipantStatus).mockRejectedValue(new Error('The participant link is invalid or expired.'));
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(screen.queryByText('Table: 1')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('invalid or expired');
  });
});
