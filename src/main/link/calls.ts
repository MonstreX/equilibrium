import type { Reply } from "../ipc/dispatch";
import type { Wire } from "./wire";

/** The answer to every call that the end of the other side has cut off. */
export const LOST = { ok: false, error: "" } satisfies Reply;

/** JSON has no `undefined`, so an argument that was left out must not become `null`. */
export const given = (args: unknown[]): unknown[] => args.slice(0, args.findLastIndex((arg) => arg !== undefined) + 1);

/** Calls that wait for their answer from a core. */
export class Calls {
  private readonly waiting = new Map<number, (reply: Reply) => void>();
  private count = 0;
  private over = false;

  constructor(private readonly wire: Wire) {
    wire.closed.then(() => {
      this.over = true;
      for (const done of this.waiting.values()) done(LOST);
      this.waiting.clear();
    });
  }

  send(to: "page" | "core", method: string, args: unknown[]): Promise<Reply> {
    if (this.over) return Promise.resolve(LOST);
    this.count++;
    const id = this.count;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.wire.send({ id, to, method, args });
    });
  }

  answered(id: number, reply: Reply): void {
    this.waiting.get(id)?.(reply);
    this.waiting.delete(id);
  }
}
