/** Keeps what the user does in its order: a paste has to wait for the clipboard, and the key after it must not overtake it. */
export class Turns {
  private waiting = 0;
  private last: Promise<void> = Promise.resolve();

  constructor(private readonly failed: (error: unknown) => void) {}

  /** Something is still under way, so what comes now has to be added, too. */
  get isBusy(): boolean {
    return this.waiting > 0;
  }

  add(step: () => Promise<void> | void): void {
    this.waiting++;
    this.last = this.last
      .then(step)
      .catch(this.failed)
      .finally(() => {
        this.waiting--;
      });
  }
}
