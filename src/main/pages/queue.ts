import { until } from "@shared/waits";

/** Work on one page: one piece after another, and each of them can be cancelled at any moment. */
export class Queue {
  private readonly stops = new Map<string, AbortController>();
  private last: Promise<unknown> = Promise.resolve();
  /** Of the piece that is being done. */
  private signal: AbortSignal | undefined;

  get busy(): boolean {
    return this.signal !== undefined;
  }

  /** Work that must ask `check` or `step` before everything it does. */
  run<T>(id: string, work: () => Promise<T>): Promise<T> {
    const stop = new AbortController();
    this.stops.set(id, stop);
    return this.after(async () => {
      this.signal = stop.signal;
      try {
        this.check();
        return await work();
      } finally {
        this.signal = undefined;
        this.stops.delete(id);
      }
    });
  }

  /** Something short that cannot be cancelled. */
  after<T>(work: () => Promise<T>): Promise<T> {
    const done = this.last.then(work);
    this.last = done.catch(() => undefined);
    return done;
  }

  /** Throws if the piece that is being done has been cancelled. */
  check(): void {
    this.signal?.throwIfAborted();
  }

  /** Waits for a step, but no longer than the piece is wanted. */
  step<T>(work: Promise<T>): Promise<T> {
    return this.signal ? until(this.signal, work) : work;
  }

  cancel(id: string, reason: Error): void {
    this.stops.get(id)?.abort(reason);
  }

  cancelAll(reason: Error, goesOn: (id: string) => boolean = () => false): void {
    for (const [id, stop] of this.stops) if (!goesOn(id)) stop.abort(reason);
  }
}
