// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: { from: mocks.from, rpc: mocks.rpc }
}));

import AdminLobby from './AdminLobby';

describe('admin lobby persistence contract', () => {
  const slides = [{ id: 'welcome', title: 'Welcome', body: 'Hello viewers' }];
  const revision = '2026-12-26T12:00:00.123456+00:00';
  const single = vi.fn();
  const eq = vi.fn(() => ({ single }));
  const select = vi.fn(() => ({ eq }));

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.from.mockReturnValue({ select });
    single.mockResolvedValue({ data: { slides, updated_at: revision }, error: null });
  });
  afterEach(cleanup);

  it('loads the singleton and saves edited slides using its exact revision', async () => {
    mocks.rpc.mockResolvedValue({ data: '2026-12-26T12:01:00+00:00', error: null });
    render(<AdminLobby />);
    const title = await screen.findByLabelText('Title');
    expect((title as HTMLInputElement).value).toBe('Welcome');
    expect(mocks.from).toHaveBeenCalledWith('tdtv_lobby_config');
    expect(select).toHaveBeenCalledWith('slides, updated_at');
    expect(eq).toHaveBeenCalledWith('id', true);
    fireEvent.change(title, { target: { value: 'New title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save lobby messages' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_save_tdtv_lobby', {
      p_slides: [{ ...slides[0], title: 'New title' }],
      p_expected_updated_at: revision
    }));
    expect(await screen.findByText(/Lobby messages saved/)).toBeTruthy();
  });

  it('shows a rejected admin save instead of reporting success', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'An active platform administrator is required.' } });
    render(<AdminLobby />);
    await screen.findByLabelText('Title');
    fireEvent.click(screen.getByRole('button', { name: 'Save lobby messages' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent',
      'Unable to save lobby slides: An active platform administrator is required.');
    expect(screen.queryByText(/Lobby messages saved/)).toBeNull();
  });
});
