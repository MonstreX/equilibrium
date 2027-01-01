import { randomBytes } from "node:crypto";
import { createServer, type Server as PipeServer } from "node:net";
import type { Events } from "@shared/api";
import type { AppState, Project } from "@shared/types";
import { z } from "zod";
import type { Order, Outcome } from "../browser/orders";
import type { Reply } from "../ipc/dispatch";
import { receiveApp } from "./hello";
import { pipeOf, removeKey, writeKey } from "./place";
import { Wire } from "./wire";

const request = z.object({
  id: z.number(),
  /** `page` for a call of the interface, which is checked once more; `core` for the app itself, see `Control`. */
  to: z.enum(["page", "core"]),
  method: z.string(),
  args: z.array(z.unknown()),
});

/** What the core tells the app: everything for the window, and what the app itself has to do with the browser. */
export interface CoreEvents extends Events {
  browserOrder: Order;
  /** Nobody waits for this order any more. */
  browserCancel: { id: string };
  /** The page belongs to the user again. */
  browserRelease: { tabId: string };
}

/** What the app itself asks of the core. */
export interface Control {
  state(): AppState;
  setWindow(size: AppState["window"]): void;
  /** A server has these projects (ADR-0015). */
  followMachine(machineId: string, projects: Project[]): void;
  /** The user has disconnected a server, or wants it again. */
  leaveMachine(machineId: string, isLeft: boolean): void;
  /** The page has crashed; everything it knew is gone. */
  windowLost(): void;
  /** Windows asks whether it may shut down, and may still be refused. */
  mayEnd(): void;
  /** Windows shuts down now. */
  ending(): void;
  /** The path of a file of a project as Windows sees it. */
  placeOnDisk(projectId: string, path: string): Promise<string>;
  /** The end of an action in the browser. */
  browserDone(orderId: string, outcome: Outcome): void;
  /** The page of a browser tab is at another address or has another title. */
  pageAt(tabId: string, url: string, title: string): void;
  /** A page wants to open another one. */
  pageOpens(tabId: string, url: string): void;
  /** Ends everything that runs, saves the state and then the core itself. */
  quit(): Promise<void>;
}

export interface ServerEvents {
  page(method: string, args: unknown[]): Promise<Reply>;
  control: Control;
  joined(): void;
  /** The app is gone, by a failure if it has not asked for the end before. */
  left(): void;
}

/** A dead app does not take the last words of the core. */
const LAST_WORDS_MS = 1000;

/** The core's end of the pipe. One app at a time; the last one wins, because the one before can only be a dead one. */
export class Server {
  private readonly secret = randomBytes(32).toString("hex");
  private readonly server: PipeServer;
  private app: Wire | undefined;
  private ready: (events: ServerEvents | null) => void = () => undefined;
  /** Comes when the core is ready; `null` if it ends before that. */
  private readonly events = new Promise<ServerEvents | null>((resolve) => {
    this.ready = resolve;
  });
  private ending = false;
  /** Messages for the user that nobody could take. */
  private readonly unsaid: Events["problem"][] = [];

  constructor(
    private readonly dataDir: string,
    private readonly build: string,
  ) {
    this.server = createServer((socket) => {
      const wire = new Wire(socket);
      this.receive(wire).catch(() => wire.destroy());
    });
  }

  /** Fails if there is already a core for this folder. From now on an app can find this one, and waits for it. */
  listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(pipeOf(this.dataDir), () => {
        try {
          writeKey(this.dataDir, { pid: process.pid, secret: this.secret });
          resolve();
        } catch (error) {
          this.server.close();
          reject(error);
        }
      });
    });
  }

  /** Everything is ready for the app. */
  publish(events: ServerEvents): void {
    this.ready(events);
  }

  /** Everything is being ended; an app that comes now has to wait for the end and start a new core. */
  announceEnd(): void {
    this.ending = true;
  }

  emit<K extends keyof CoreEvents>(event: K, payload: CoreEvents[K]): void {
    if (this.app) this.app.send({ event, payload });
    else if (event === "problem") this.unsaid.push(payload as Events["problem"]);
  }

  async close(): Promise<void> {
    this.ready(null);
    removeKey(this.dataDir);
    this.server.close();
    this.app?.end();
    await Promise.race([this.app?.closed, new Promise((resolve) => setTimeout(resolve, LAST_WORDS_MS))]);
  }

  private async receive(wire: Wire): Promise<void> {
    const events = await this.events;
    const about = { build: this.build, ending: this.ending };
    if (!events || !(await receiveApp(wire, this.secret, about))) {
      wire.destroy();
      return;
    }
    this.app?.destroy();
    this.app = wire;
    wire.closed.then(() => {
      if (this.app !== wire) return;
      this.app = undefined;
      events.left();
    });
    events.joined();
    wire.listen((message) => void this.answer(wire, events, message));
    for (const problem of this.unsaid.splice(0)) this.emit("problem", problem);
  }

  private async answer(wire: Wire, events: ServerEvents, message: unknown): Promise<void> {
    const parsed = request.safeParse(message);
    if (!parsed.success) {
      wire.destroy();
      return;
    }
    const { id, to, method, args } = parsed.data;
    const reply = to === "page" ? await events.page(method, args) : await obey(events.control, method, args);
    wire.send({ id, reply });
  }
}

async function obey(control: Control, method: string, args: unknown[]): Promise<Reply> {
  try {
    if (!Object.hasOwn(control, method)) throw new Error(`Unknown request: ${method}`);
    const act = control[method as keyof Control] as (...values: unknown[]) => unknown;
    return { ok: true, value: await act(...args) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
