const CHECKS = 30;
const REST_MS = 30 * 60_000;

/** Ends a core whose app has failed and was not started again, once nothing has worked in it for half an hour. */
export class Idle {
  private timer: NodeJS.Timeout | undefined;
  private since = 0;

  constructor(
    private readonly works: () => boolean,
    private readonly end: () => void,
    private readonly restMs = REST_MS,
  ) {}

  /** The app is not there. */
  begin(): void {
    this.stop();
    this.since = Date.now();
    this.timer = setInterval(() => this.check(), this.restMs / CHECKS);
  }

  /** The app is there again. */
  stop(): void {
    clearInterval(this.timer);
  }

  private check(): void {
    if (this.works()) this.since = Date.now();
    if (Date.now() - this.since < this.restMs) return;
    this.stop();
    this.end();
  }
}
