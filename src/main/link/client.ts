import { connect, type Socket } from "node:net";
import { t } from "@shared/texts";
import type { Reply } from "../ipc/dispatch";
import { type About, greetCore } from "./hello";
import type { Control, CoreEvents } from "./server";
import { Wire } from "./wire";

export type Receive = <K extends keyof CoreEvents>(event: K, payload: CoreEvents[K]) => void;

/** The answer to every call that the end of the core has cut off. */
const LOST = { ok: false, error: "" } satisfies Reply;

/** The core has gone before it could answer. */
export class LostError extends Error {}

/** `null` if nobody listens there. */
function reach(pipe: string): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = connect(pipe, () => resolve(socket));
    socket.once("error", () => resolve(null));
  });
}

/**
 * Whether somebody still listens there after this time. A process that was killed takes connections for a moment and closes
 * them at its end. One connection waits for that: many would use up the pipe of a process that hangs.
 */
export function staysServed(pipe: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(pipe);
    const timer = setTimeout(() => {
      resolve(true);
      socket.destroy();
    }, ms);
    // `close` always follows, also if nobody is there.
    socket.on("error", () => undefined);
    socket.on("close", () => {
      clearTimeout(timer);
      resolve(false);
    });
    socket.resume();
  });
}

/** The app's end of the pipe. */
export class Link {
  readonly closed: Promise<void>;
  private readonly waiting = new Map<number, (reply: Reply) => void>();
  private requests = 0;
  private over = false;
  readonly build: string;
  /** The core ends everything at this moment, so it is not one to work with. */
  readonly ending: boolean;

  private constructor(
    private readonly wire: Wire,
    { build, ending }: About,
    receive: Receive,
  ) {
    this.build = build;
    this.ending = ending;
    this.closed = wire.closed.then(() => {
      this.over = true;
      for (const done of this.waiting.values()) done(LOST);
      this.waiting.clear();
    });
    // The other side has proved that it is the core, so its messages need no check.
    wire.listen((message) => {
      const { id, reply, event, payload } = message as { id: number; reply?: Reply; event: "problem"; payload: never };
      if (!reply) return receive(event, payload);
      this.waiting.get(id)?.(reply);
      this.waiting.delete(id);
    });
  }

  /** `null` if there is no core or it is another one. Fails with `SilentError` if the core hangs. */
  static async open(pipe: string, secret: string, receive: Receive, timeout?: number): Promise<Link | null> {
    const socket = await reach(pipe);
    if (!socket) return null;
    const wire = new Wire(socket);
    let gone = false;
    wire.closed.then(() => {
      gone = true;
    });
    try {
      const about = await greetCore(wire, secret, timeout);
      if (about) return new Link(wire, about, receive);
    } catch (error) {
      if (!gone) {
        wire.destroy();
        throw error;
      }
    }
    wire.destroy();
    return null;
  }

  /** A call of the page. */
  async call(method: string, args: unknown[]): Promise<Reply> {
    // JSON has no `undefined`, so an argument that was left out must not become `null`.
    const given = args.slice(0, args.findLastIndex((arg) => arg !== undefined) + 1);
    const reply = await this.request("page", method, given);
    return reply === LOST ? { ok: false, error: t().background.lost } : reply;
  }

  async ask<K extends keyof Control>(
    method: K,
    ...args: Parameters<Control[K]>
  ): Promise<Awaited<ReturnType<Control[K]>>> {
    const reply = await this.request("core", method, args);
    if (reply === LOST) throw new LostError(t().background.lost);
    if (!reply.ok) throw new Error(reply.error);
    return reply.value as Awaited<ReturnType<Control[K]>>;
  }

  private request(to: "page" | "core", method: string, args: unknown[]): Promise<Reply> {
    if (this.over) return Promise.resolve(LOST);
    this.requests++;
    const id = this.requests;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.wire.send({ id, to, method, args });
    });
  }
}
