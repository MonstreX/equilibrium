import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { vi } from "vitest";

const FACTS = "os=Linux cpu=x86_64 libc=2.41";

/** Stands for `ssh` with a machine behind it. A real one is in `tests/app/server.e2e.ts`. */
export class Ssh extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  heard = "";
  private hasEnded = false;
  readonly kill = vi.fn(() => this.end(null));

  constructor(readonly mayAsk: boolean) {
    super();
    this.stdin.on("data", (data) => {
      this.heard += data;
    });
    // The relay ends with its input.
    this.stdin.once("finish", () => this.end(0));
  }
  end(code: number | null): void {
    if (this.hasEnded) return;
    this.hasEnded = true;
    this.stdout.end();
    this.stdin.destroy();
    setTimeout(() => this.emit("close", code), 5);
  }
  say(message: unknown): void {
    this.stdout.write(`${JSON.stringify(message)}\n`);
  }
  login(app = 1, node = 1): void {
    this.stdout.write(`motd\n\nequilibrium-machine ${FACTS} node=${node} app=${app}\n`);
  }
  ready(kept = false, state: unknown = {}): void {
    this.login();
    this.say({ ready: { kept, state } });
  }
}
