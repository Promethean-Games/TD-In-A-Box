export interface HeartbeatHealth {
  startedAt: number;
  lastAcknowledgedAt: number | null;
  failures: number;
  lastError: string | null;
  nextRetryAt: number | null;
  terminal: boolean;
}

export class BroadcastHeartbeat {
  private timer: number | null = null;
  private inFlight = false;
  private pending = false;
  private stopped = false;
  private state: HeartbeatHealth = {
    startedAt: Date.now(), lastAcknowledgedAt: null, failures: 0, lastError: null, nextRetryAt: null, terminal: false
  };

  constructor(private readonly send: () => Promise<void>, private readonly changed: () => void) {}

  get health(): HeartbeatHealth { return this.state; }

  start(): void {
    window.addEventListener('focus', this.wake);
    window.addEventListener('online', this.wake);
    document.addEventListener('visibilitychange', this.visible);
    this.wake();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) window.clearTimeout(this.timer);
    window.removeEventListener('focus', this.wake);
    window.removeEventListener('online', this.wake);
    document.removeEventListener('visibilitychange', this.visible);
  }

  wake = (): void => {
    if (this.stopped || this.state.terminal) return;
    if (this.inFlight) { this.pending = true; return; }
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    void this.run();
  };

  private visible = (): void => {
    if (document.visibilityState === 'visible') this.wake();
  };

  private async run(): Promise<void> {
    this.inFlight = true;
    this.state = { ...this.state, nextRetryAt: null };
    this.changed();
    try {
      await this.send();
      if (this.stopped) return;
      this.state = { ...this.state, lastAcknowledgedAt: Date.now(), failures: 0, lastError: null, nextRetryAt: null, terminal: false };
    } catch (error) {
      if (this.stopped) return;
      const terminal = error instanceof Error && error.message.includes('replaced or ended');
      this.state = {
        ...this.state, failures: this.state.failures + 1, terminal,
        lastError: terminal ? 'Broadcast was replaced or ended.' : 'Heartbeat failed. Check connection and sign-in.'
      };
    } finally {
      this.inFlight = false;
      if (!this.stopped) {
        if (this.state.terminal) this.pending = false;
        if (this.pending) {
          this.pending = false;
          this.wake();
        } else if (!this.state.terminal) {
          const delay = this.state.failures ? Math.min(30_000, 2_000 * 2 ** Math.min(this.state.failures - 1, 4)) : 30_000;
          this.state = { ...this.state, nextRetryAt: Date.now() + delay };
          this.timer = window.setTimeout(this.wake, delay);
        }
        this.changed();
      }
    }
  }
}
