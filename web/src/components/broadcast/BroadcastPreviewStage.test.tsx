// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BroadcastPreviewStage from './BroadcastPreviewStage';

const overlays = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock('@/components/BroadcastPreviewOverlay', () => ({
  default: (props: unknown) => { overlays.render(props); return <div data-testid="overlay" />; }
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('shared broadcast preview stage', () => {
  it('retains the tournament preview video lifecycle and hides inactive overlays', () => {
    const videoRef = createRef<HTMLVideoElement>();
    const stageRef = createRef<HTMLDivElement>();
    const onVideoActiveChange = vi.fn();
    const view = render(<BroadcastPreviewStage videoRef={videoRef} stageRef={stageRef} videoActive={false}
      emptyTitle="Broadcast preview inactive" emptyDetail="Connect a camera and map it to a table."
      frame={null} onVideoActiveChange={onVideoActiveChange} />);
    expect(screen.getByText('Broadcast preview inactive')).toBeTruthy();
    expect(videoRef.current).toBe(screen.getByLabelText('Camera preview'));
    expect(stageRef.current?.className).toContain('broadcast-preview-stage--empty');
    fireEvent.playing(videoRef.current!);
    expect(onVideoActiveChange).toHaveBeenLastCalledWith(true);
    view.rerender(<BroadcastPreviewStage videoRef={videoRef} stageRef={stageRef} videoActive
      emptyTitle="Broadcast preview inactive" emptyDetail="Connect a camera and map it to a table."
      frame={null} onVideoActiveChange={onVideoActiveChange} />);
    expect(screen.queryByText('Broadcast preview inactive')).toBeNull();
    expect(stageRef.current?.className).not.toContain('broadcast-preview-stage--empty');
    fireEvent.waiting(videoRef.current!);
    expect(onVideoActiveChange).toHaveBeenLastCalledWith(false);
    fireEvent.ended(videoRef.current!);
    expect(onVideoActiveChange).toHaveBeenLastCalledWith(false);
    expect(overlays.render).toHaveBeenCalledWith({ frame: null, tdLogos: undefined });
  });
});
