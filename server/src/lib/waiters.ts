/**
 * In-memory long-poll registry.
 *
 * Devices hold a GET /v1/messages?wait=25 open; when something is queued for
 * them the waiter is resolved immediately. This keeps latency low without a
 * push service (and therefore without Google/Apple ever seeing metadata),
 * while staying far cheaper on battery than tight polling.
 */
export class Waiters {
  private readonly waiting = new Map<string, Set<() => void>>();

  wait(deviceId: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.remove(deviceId, finish);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      let set = this.waiting.get(deviceId);
      if (!set) {
        set = new Set();
        this.waiting.set(deviceId, set);
      }
      set.add(finish);
    });
  }

  notify(deviceId: string): void {
    const set = this.waiting.get(deviceId);
    if (!set) return;
    for (const fn of [...set]) fn();
  }

  private remove(deviceId: string, fn: () => void): void {
    const set = this.waiting.get(deviceId);
    if (!set) return;
    set.delete(fn);
    if (set.size === 0) this.waiting.delete(deviceId);
  }

  clear(): void {
    for (const set of this.waiting.values()) for (const fn of [...set]) fn();
    this.waiting.clear();
  }
}
