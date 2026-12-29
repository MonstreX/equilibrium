import type { Socket } from "node:net";

/** Nobody has a reason to say more than this before both sides know each other. */
const STRANGER_LIMIT = 10_000;

/** Messages between the app and its core: one line of JSON each. */
export class Wire {
  /** Resolves when the other side is gone. */
  readonly closed: Promise<void>;
  private readonly early: unknown[] = [];
  private listener: ((message: unknown) => void) | undefined;
  /** Pieces of a line whose end has not come yet. */
  private parts: string[] = [];
  private length = 0;
  private limit = STRANGER_LIMIT;

  constructor(private readonly socket: Socket) {
    socket.setEncoding("utf8");
    socket.on("data", (text) => this.receive(String(text)));
    // The end of the other side is an ordinary event here, and `close` always follows.
    socket.on("error", () => undefined);
    this.closed = new Promise((resolve) => socket.once("close", () => resolve()));
  }

  /** From now on lines may have any length. */
  trust(): void {
    this.limit = Number.POSITIVE_INFINITY;
  }

  send(message: unknown): void {
    if (this.socket.writable) this.socket.write(`${JSON.stringify(message)}\n`);
  }

  /** What has come before is passed on first. */
  listen(listener: (message: unknown) => void): void {
    this.listener = listener;
    for (const message of this.early.splice(0)) listener(message);
  }

  /** The next single message as `read` understands it. It is read before anything that has come together with it. */
  next<T>(timeout: number, read: (message: unknown) => T): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new SilentError()), timeout);
      const done = () => {
        clearTimeout(timer);
        this.listener = undefined;
      };
      const take = (message: unknown) => {
        done();
        try {
          resolve(read(message));
        } catch (error) {
          reject(error);
        }
      };
      this.closed.then(() => {
        done();
        reject(new Error("The other side has closed the connection."));
      });
      if (this.early.length > 0) take(this.early.shift());
      else this.listener = take;
    });
  }

  /** Everything said before still arrives. */
  end(): void {
    this.socket.end();
  }

  destroy(): void {
    this.socket.destroy();
  }

  private receive(text: string): void {
    let start = 0;
    for (let end = text.indexOf("\n"); end >= 0; end = text.indexOf("\n", start)) {
      const line = this.parts.join("") + text.slice(start, end);
      this.parts = [];
      this.length = 0;
      start = end + 1;
      if (!this.pass(line)) return;
    }
    if (start === text.length) return;
    this.parts.push(text.slice(start));
    this.length += text.length - start;
    if (this.length > this.limit) this.destroy();
  }

  /** Returns false if the other side does not speak this language. */
  private pass(line: string): boolean {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.destroy();
      return false;
    }
    if (this.listener) this.listener(message);
    else this.early.push(message);
    return true;
  }
}

/** The other side is there but does not answer. */
export class SilentError extends Error {
  constructor() {
    super("The other side does not answer.");
  }
}
