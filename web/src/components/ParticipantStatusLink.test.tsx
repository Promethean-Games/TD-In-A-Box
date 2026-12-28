// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import QRCode from 'qrcode';
import { ParticipantStatusLink } from './ParticipantStatusLink';
import type { Player } from '@/lib/tournament';
import { issueParticipantLink, listParticipantAlertStatuses } from '@/lib/participantStatus';

vi.mock('@/lib/participantStatus', () => ({
  issueParticipantLink: vi.fn(),
  listParticipantAlertStatuses: vi.fn().mockResolvedValue({})
}));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,abc') } }));

const players: Player[] = [{
  id: 'alice', displayName: 'Alice', entryOrder: 1, seed: 1, status: 'REGISTERED',
  wins: 0, losses: 0, eliminated: false, identityMode: 'LOCAL_ONLY', universalProfileId: null
}, {
  id: 'bob', displayName: 'Bob', entryOrder: 2, seed: 2, status: 'REGISTERED',
  wins: 0, losses: 0, eliminated: false, identityMode: 'LOCAL_ONLY', universalProfileId: null
}];

beforeEach(() => {
  vi.mocked(listParticipantAlertStatuses).mockResolvedValue({});
  vi.mocked(QRCode.toDataURL).mockImplementation(() => Promise.resolve('data:image/png;base64,abc'));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('private participant QR', () => {
  it('distinguishes push-service acceptance from player acknowledgment', async () => {
    vi.mocked(listParticipantAlertStatuses).mockResolvedValueOnce({ alice: 'accepted', bob: 'acknowledged' });
    render(<ParticipantStatusLink tournamentId="tournament" players={players} />);
    expect(await screen.findByText('Alice: Sent to push service')).toBeTruthy();
    expect(screen.getByText('Bob: On the way')).toBeTruthy();
  });

  it('requires confirmation and keeps the selected player fixed while issuing the link', async () => {
    let resolveLink!: (link: string) => void;
    vi.mocked(issueParticipantLink).mockReturnValue(new Promise((resolve) => { resolveLink = resolve; }));
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<ParticipantStatusLink tournamentId="tournament" players={players} />);
    const select = screen.getByLabelText('Player') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'alice' } });
    const button = screen.getByRole('button', { name: 'Create notification QR code' });
    fireEvent.click(button);
    expect(issueParticipantLink).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(issueParticipantLink).toHaveBeenCalledWith('tournament', 'alice');
    expect(select.disabled).toBe(true);
    resolveLink('https://example.test/participant-status#secret');
    expect(await screen.findByAltText('Private participant status QR code')).toBeTruthy();
    await waitFor(() => expect(select.disabled).toBe(false));
    fireEvent.change(select, { target: { value: 'bob' } });
    expect(screen.queryByAltText('Private participant status QR code')).toBeNull();
    expect(screen.queryByLabelText('Private participant link')).toBeNull();
  });
});
