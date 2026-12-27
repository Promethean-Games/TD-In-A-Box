// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useVenueAdvertising } from './useVenueAdvertising';
import { publishedVenueAdvertising, type VenueBranding } from './venueAdvertising';

vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: true }));
vi.mock('./venueAdvertising', () => ({ publishedVenueAdvertising: vi.fn() }));
const fetchBranding = vi.mocked(publishedVenueAdvertising);
const branding = (name: string): VenueBranding => ({
  branding: { display_name: name, logo_path: null, website_url: null }, placements: []
});

describe('venue advertising selection', () => {
  afterEach(() => { vi.resetAllMocks(); });
  it('clears immediately on switch and ignores stale responses, including on return to a previous broadcast', async () => {
    let resolveA!: (value: VenueBranding | null) => void;
    let resolveB!: (value: VenueBranding | null) => void;
    fetchBranding.mockReturnValueOnce(new Promise((resolve) => { resolveA = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { resolveB = resolve; }))
      .mockResolvedValueOnce(branding('Updated A'));
    const { result, rerender } = renderHook(({ id }: { id: string | undefined }) => useVenueAdvertising(id),
      { initialProps: { id: 'a' as string | undefined } });
    rerender({ id: 'b' });
    expect(result.current).toBeNull();
    await act(async () => { resolveA(branding('Stale A')); });
    expect(result.current).toBeNull();
    await act(async () => { resolveB(branding('Venue B')); });
    expect(result.current?.branding?.display_name).toBe('Venue B');
    rerender({ id: 'a' });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current?.branding?.display_name).toBe('Updated A'));
    rerender({ id: undefined });
    expect(result.current).toBeNull();
  });
});
