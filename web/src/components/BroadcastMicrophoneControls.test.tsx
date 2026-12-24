// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BroadcastMicrophoneControls from './BroadcastMicrophoneControls';

type TestTrack = {
  enabled: boolean;
  readyState: string;
  onended: (() => void) | null;
  stop: ReturnType<typeof vi.fn>;
};

function makeStream() {
  const track: TestTrack = { enabled: true, readyState: 'live', onended: null, stop: vi.fn() };
  return {
    track,
    stream: { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream
  };
}

const inputs = [
  { kind: 'audioinput', deviceId: 'default', label: 'Default' },
  { kind: 'audioinput', deviceId: 'mic-1', label: 'USB microphone' },
  { kind: 'audioinput', deviceId: 'mic-2', label: 'Webcam microphone' },
  { kind: 'videoinput', deviceId: 'camera-1', label: 'Camera' }
];
let media: EventTarget & { getUserMedia: ReturnType<typeof vi.fn>; enumerateDevices: ReturnType<typeof vi.fn> };
let contexts: Array<{ close: ReturnType<typeof vi.fn>; source: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }; analyser: { disconnect: ReturnType<typeof vi.fn> } }>;

beforeEach(() => {
  contexts = [];
  media = Object.assign(new EventTarget(), {
    getUserMedia: vi.fn(),
    enumerateDevices: vi.fn().mockResolvedValue(inputs)
  });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media });
  vi.stubGlobal('AudioContext', class {
    state = 'running';
    source = { connect: vi.fn(), disconnect: vi.fn() };
    analyser = {
      fftSize: 256, disconnect: vi.fn(),
      getByteTimeDomainData: (array: Uint8Array) => array.fill(160)
    };
    close = vi.fn().mockResolvedValue(undefined);
    constructor() { contexts.push(this); }
    createMediaStreamSource() { return this.source; }
    createAnalyser() { return this.analyser; }
  });
  vi.stubGlobal('requestAnimationFrame', vi.fn().mockReturnValue(1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('microphone setup', () => {
  it('keeps the previous microphone until the receiver accepts its replacement', async () => {
    const first = makeStream();
    const next = makeStream();
    let accept!: () => void;
    const onChange = vi.fn().mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => new Promise<void>((resolve) => { accept = resolve; }));
    media.getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(next.stream);
    const user = userEvent.setup();
    render(<BroadcastMicrophoneControls onChange={onChange} />);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    await screen.findByRole('option', { name: 'USB microphone' });
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'mic-1');
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(first.track.stop).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Audio Input') as HTMLSelectElement).value).toBe('');
    await user.click(screen.getByRole('button', { name: 'Mute microphone' }));
    expect(first.track.enabled).toBe(false);
    expect(next.track.enabled).toBe(false);
    await act(async () => { accept(); });
    await waitFor(() => expect(first.track.stop).toHaveBeenCalledTimes(1));
    expect(next.track.enabled).toBe(false);
    expect(next.track.stop).not.toHaveBeenCalled();
  });

  it('retains the previous microphone and selection if the receiver rejects a replacement', async () => {
    const first = makeStream();
    const next = makeStream();
    const onChange = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Audio replacement failed'));
    media.getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(next.stream);
    const user = userEvent.setup();
    render(<BroadcastMicrophoneControls onChange={onChange} />);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    await screen.findByRole('option', { name: 'USB microphone' });
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'mic-1');
    expect((await screen.findByRole('alert')).textContent).toContain('Audio replacement failed');
    expect(first.track.stop).not.toHaveBeenCalled();
    expect(next.track.stop).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText('Audio Input') as HTMLSelectElement).value).toBe('');
    await user.click(screen.getByRole('button', { name: 'Mute microphone' }));
    expect(first.track.enabled).toBe(false);
  });

  it('restores the previous microphone if the replacement disconnects during handoff', async () => {
    const first = makeStream();
    const next = makeStream();
    let accept!: () => void;
    const onChange = vi.fn().mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => new Promise<void>((resolve) => { accept = resolve; }))
      .mockResolvedValueOnce(undefined);
    media.getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(next.stream);
    const user = userEvent.setup();
    render(<BroadcastMicrophoneControls onChange={onChange} />);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    await screen.findByRole('option', { name: 'USB microphone' });
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'mic-1');
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    next.track.readyState = 'ended';
    await act(async () => { accept(); });
    expect((await screen.findByRole('alert')).textContent).toContain('disconnected during the switch');
    expect(onChange).toHaveBeenLastCalledWith(first.track, '');
    expect(first.track.stop).not.toHaveBeenCalled();
    expect(next.track.stop).toHaveBeenCalledTimes(1);
  });
  it('captures independently, switches devices, preserves mute and releases resources', async () => {
    const first = makeStream();
    const second = makeStream();
    const third = makeStream();
    media.getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream).mockResolvedValueOnce(third.stream);
    const user = userEvent.setup();
    const view = render(<BroadcastMicrophoneControls onChange={vi.fn().mockResolvedValue(undefined)} />);
    expect(await screen.findByRole('option', { name: 'USB microphone' })).toBeTruthy();
    expect(await screen.findByText('Microphone Active')).toBeTruthy();
    expect(media.getUserMedia).toHaveBeenCalledWith({ video: false, audio: true });
    await waitFor(() => expect((screen.getByLabelText('Microphone input level') as HTMLMeterElement).value).toBe(50));
    expect(contexts[0].source.connect).toHaveBeenCalledWith(contexts[0].analyser);

    await user.click(screen.getByRole('button', { name: 'Mute microphone' }));
    expect(first.track.enabled).toBe(false);
    expect((screen.getByLabelText('Microphone input level') as HTMLMeterElement).value).toBe(0);
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'mic-1');
    await waitFor(() => expect(media.getUserMedia).toHaveBeenLastCalledWith({
      video: false, audio: { deviceId: { exact: 'mic-1' } }
    }));
    await waitFor(() => expect(second.track.enabled).toBe(false));
    expect(first.track.stop).toHaveBeenCalledTimes(1);
    expect(contexts[0].source.disconnect).toHaveBeenCalled();
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Unmute microphone' }));
    expect(second.track.enabled).toBe(true);

    await user.selectOptions(screen.getByLabelText('Audio Input'), 'mic-2');
    await waitFor(() => expect(media.getUserMedia).toHaveBeenCalledTimes(3));
    expect(second.track.stop).toHaveBeenCalledTimes(1);
    expect(third.track.enabled).toBe(true);
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'none');
    expect(third.track.stop).toHaveBeenCalledTimes(1);
    expect(media.getUserMedia).toHaveBeenCalledTimes(3);
    expect(contexts[2].close).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('reports denied permission and can retry', async () => {
    const next = makeStream();
    media.getUserMedia.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError')).mockResolvedValueOnce(next.stream);
    const user = userEvent.setup();
    const view = render(<BroadcastMicrophoneControls onChange={vi.fn().mockResolvedValue(undefined)} />);
    expect((await screen.findByRole('alert')).textContent).toContain('permission denied');
    await user.click(screen.getByRole('button', { name: 'Retry microphone' }));
    await waitFor(() => expect(contexts).toHaveLength(1));
    expect(screen.queryByRole('alert')).toBeNull();
    view.unmount();
    expect(next.track.stop).toHaveBeenCalledTimes(1);
  });

  it('reports disconnection, refreshes the device list, and releases the meter', async () => {
    const first = makeStream();
    media.getUserMedia.mockResolvedValue(first.stream);
    render(<BroadcastMicrophoneControls onChange={vi.fn().mockResolvedValue(undefined)} />);
    await waitFor(() => expect(first.track.onended).not.toBeNull());
    media.enumerateDevices.mockResolvedValue([{ kind: 'audioinput', deviceId: 'mic-3', label: 'Bluetooth microphone' }]);
    act(() => { first.track.onended?.(); media.dispatchEvent(new Event('devicechange')); });
    expect((await screen.findByRole('alert')).textContent).toContain('disconnected');
    expect(await screen.findByRole('option', { name: 'Bluetooth microphone' })).toBeTruthy();
    expect(first.track.stop).toHaveBeenCalledTimes(1);
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
  });

  it('stops a late capture after the selection changes or the component unmounts', async () => {
    const late = makeStream();
    let resolve!: (stream: MediaStream) => void;
    media.getUserMedia.mockReturnValue(new Promise<MediaStream>((done) => { resolve = done; }));
    const user = userEvent.setup();
    const onChange = vi.fn().mockResolvedValue(undefined);
    const view = render(<BroadcastMicrophoneControls onChange={onChange} />);
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'none');
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null, 'none'));
    await act(async () => { resolve(late.stream); });
    expect(late.track.stop).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText('Audio Input') as HTMLSelectElement).value).toBe('none');
    expect(contexts).toHaveLength(0);
    view.unmount();
  });
});
