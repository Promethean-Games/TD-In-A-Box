// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CameraThumbnail from './CameraThumbnail';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('reuses the provided muted stream and selects the camera on click', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const stream = {} as MediaStream;
  const onSelect = vi.fn();
  const { container, unmount } = render(<CameraThumbnail name="Phone camera" stream={stream}
    selected={false} onSelect={onSelect} />);
  const video = container.querySelector('video')!;
  expect(video.srcObject).toBe(stream);
  expect(video.muted).toBe(true);
  expect(video.playsInline).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Phone camera' }));
  expect(onSelect).toHaveBeenCalledOnce();
  unmount();
  expect(video.srcObject).toBeNull();
});
