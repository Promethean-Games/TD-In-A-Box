import { describe, expect, it, vi } from 'vitest';
import { exitPreviewFullscreen, getFullscreenElement, requestPreviewFullscreen } from './usePreviewFullscreen';

describe('preview fullscreen browser APIs', () => {
  it('requests native fullscreen with the preview as receiver', async () => {
    const request = vi.fn().mockResolvedValue(undefined);
    const target = { requestFullscreen: request } as unknown as HTMLElement;
    await expect(requestPreviewFullscreen(target)).resolves.toBe(true);
    expect(request.mock.instances[0]).toBe(target);
  });

  it('uses the WebKit API when the standard API is unavailable', async () => {
    const request = vi.fn();
    const target = { webkitRequestFullscreen: request } as unknown as HTMLElement;
    await expect(requestPreviewFullscreen(target)).resolves.toBe(true);
    expect(request.mock.instances[0]).toBe(target);
    const exit = vi.fn();
    const doc = { webkitFullscreenElement: target, webkitExitFullscreen: exit } as unknown as Document;
    expect(getFullscreenElement(doc)).toBe(target);
    await exitPreviewFullscreen(doc);
    expect(exit.mock.instances[0]).toBe(doc);
  });

  it('reports an unavailable or rejected native request', async () => {
    await expect(requestPreviewFullscreen({} as HTMLElement)).resolves.toBe(false);
    const denied = { requestFullscreen: vi.fn().mockRejectedValue(new Error('Denied')) } as unknown as HTMLElement;
    await expect(requestPreviewFullscreen(denied)).rejects.toThrow('Denied');
  });

  it('exits the standard fullscreen API and surfaces exit failures', async () => {
    const exit = vi.fn().mockResolvedValue(undefined);
    const doc = { fullscreenElement: {}, exitFullscreen: exit } as unknown as Document;
    await exitPreviewFullscreen(doc);
    expect(exit.mock.instances[0]).toBe(doc);
    await expect(exitPreviewFullscreen({} as Document)).rejects.toThrow('Fullscreen exit is unavailable');
  });
});
