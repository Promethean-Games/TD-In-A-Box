import { describe, expect, it, vi } from 'vitest';
import { createPreviewStateReceiver, createPreviewStateSender, type RemoteCameraPreviewState } from './remoteCameraPreview';

function state(overrides: Partial<RemoteCameraPreviewState> = {}): RemoteCameraPreviewState {
  return {
    aspectRatio: 16 / 7,
    stageWidth: 800,
    viewportWidth: 1200,
    isSelected: true,
    available: true,
    frame: {
      id: 'race',
      kind: 'RACE',
      label: 'Race',
      durationSeconds: 10,
      title: 'Round 1',
      subtitle: 'Table 1',
      matchLabel: 'Round 1 • Match 1',
      raceTo: 2,
      players: [{ id: 'a', name: 'Alice', score: 2 }, { id: 'b', name: 'Bob', score: 1 }],
      showScores: true
    },
    ...overrides
  };
}

describe('remote camera preview synchronization', () => {
  it('sends and reconstructs large overlay updates in order without duplicate states', () => {
    const received = vi.fn();
    const receive = createPreviewStateReceiver(received);
    const channel = {
      readyState: 'open',
      bufferedAmount: 0,
      bufferedAmountLowThreshold: 0,
      addEventListener: vi.fn(),
      send: (message: string) => receive(message)
    } as unknown as RTCDataChannel;
    const send = createPreviewStateSender(channel);
    const first = state({ frame: { ...state().frame!, logoDataUrl: `data:image/png;base64,${'a'.repeat(25000)}` } });
    const second = state({
      frame: null, aspectRatio: 16 / 10, isSelected: false,
      tdLogos: { top_center_path: 'director/top.png', bottom_right_path: null }
    });

    send(first);
    send(first);
    send(second);

    expect(received.mock.calls).toEqual([[first], [second]]);
  });

  it('waits for buffer capacity before sending and preserves update order', () => {
    const received = vi.fn();
    const receive = createPreviewStateReceiver(received);
    let flush = () => {};
    const channel = {
      readyState: 'open',
      bufferedAmount: 300000,
      bufferedAmountLowThreshold: 0,
      addEventListener: (_event: string, handler: () => void) => { flush = handler; },
      send: (message: string) => receive(message)
    } as unknown as RTCDataChannel;
    const send = createPreviewStateSender(channel);
    const first = state();
    const second = state({ frame: null });
    send(first);
    send(second);
    expect(received).not.toHaveBeenCalled();
    Object.defineProperty(channel, 'bufferedAmount', { value: 0 });
    flush();
    expect(received.mock.calls).toEqual([[first], [second]]);
  });

  it('rejects invalid states and can receive the next valid update', () => {
    const received = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const receive = createPreviewStateReceiver(received);
    receive('{"parts":1}');
    receive('{"aspectRatio":1,"isSelected":true,"frame":{"players":"invalid"}}');
    receive('{"parts":1}');
    receive(JSON.stringify(state({ frame: null })));
    expect(received).toHaveBeenCalledOnce();
    expect(received).toHaveBeenCalledWith(state({ frame: null }));
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
