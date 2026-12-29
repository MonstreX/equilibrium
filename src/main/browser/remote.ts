import { randomUUID } from "node:crypto";
import type { Order, Outcome, Report } from "./orders";

interface Waiting {
  resolve(report: Report): void;
  reject(error: Error): void;
  /** Nobody asks for the end any more. */
  over(): void;
}

/** Longer than any single action may take in the page. */
const PATIENCE_MS = 90_000;

/** The pages as the core sees them: they live in the process with the window, which may fail or not be there. */
export class Remote {
  private readonly waiting = new Map<string, Waiting>();
  private here = false;

  constructor(
    private readonly send: (order: Order) => void,
    /** Stops an order nobody waits for any more. */
    private readonly cancel: (orderId: string) => void,
    private readonly patience = PATIENCE_MS,
  ) {}

  joined(): void {
    this.here = true;
  }

  lost(): void {
    this.here = false;
    const error = new Error("The window of the app has failed during this action. It is not known how far it got.");
    for (const id of [...this.waiting.keys()]) this.take(id)?.reject(error);
  }

  /** With the signal the action itself ends too, not only the waiting for it. */
  ask(order: Omit<Order, "id">, signal?: AbortSignal): Promise<Report> {
    if (!this.here) return Promise.reject(new Error("The app has no window at this moment, so there is no browser."));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const giveUp = (reason: Error) => {
        this.take(id)?.reject(reason);
        this.cancel(id);
      };
      const stop = () => giveUp(signal?.reason);
      const timer = setTimeout(() => giveUp(new Error("The page has not answered in time.")), this.patience);
      const over = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
      };
      this.waiting.set(id, { resolve, reject, over });
      this.send({ id, ...order });
      signal?.addEventListener("abort", stop, { once: true });
      if (signal?.aborted) stop();
    });
  }

  done(id: string, outcome: Outcome): void {
    const waiting = this.take(id);
    if ("report" in outcome) waiting?.resolve(outcome.report);
    else waiting?.reject(new Error(outcome.problem));
  }

  private take(id: string): Waiting | undefined {
    const waiting = this.waiting.get(id);
    this.waiting.delete(id);
    waiting?.over();
    return waiting;
  }
}
