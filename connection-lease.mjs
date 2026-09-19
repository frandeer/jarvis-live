export const RECONNECT_GRACE_MS = 10000;

export class ConnectionLease {
  constructor(onExpired, delay = RECONNECT_GRACE_MS, timers = globalThis) {
    this.onExpired = onExpired; this.delay = delay; this.timers = timers; this.count = 0; this.timer = null;
  }
  attach() {
    this.count++;
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
    let detached = false;
    return () => {
      if (detached) return;
      detached = true;
      this.count--;
      if (this.count === 0) this.timer = this.timers.setTimeout(() => {
        this.timer = null;
        if (this.count === 0) this.onExpired();
      }, this.delay);
    };
  }
  cancel() {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }
}
