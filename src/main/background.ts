import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { t } from "@shared/texts";
import type { AppState } from "@shared/types";
import { type ChildProcess, endDetached, spawnDetached } from "./env/detached";
import type { Reply } from "./ipc/dispatch";
import { Link, LostError, type Receive, staysServed } from "./link/client";
import { buildOf, pipeOf, readKey, removeKey } from "./link/place";
import type { Control } from "./link/server";
import { SilentError } from "./link/wire";
import { isFromNewer } from "./state-format";

const START_MS = 20_000;
const TRY_AGAIN_MS = 50;
/**
 * `end` is longer than the core needs for its ordinary end, also with a merge of conversations under way. `look`: after
 * this time work under another build is looked at again.
 */
const PATIENCE = { answer: 5000, end: 30_000, look: 2000 };
/** The core has already ended everything; only its own process is left. */
const LAST_STEP_MS = 5000;
/** A process that was killed still takes connections for a moment, longer on a busy computer. */
const DYING_MS = 1000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether the promise is fulfilled in time. */
async function within(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(resolve, ms, false);
  });
  try {
    return await Promise.race([promise.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

export interface Place {
  dataDir: string;
  /** The built `core.ts`. */
  script: string;
  /** The scripts from `resources/shell`. */
  scripts: string;
  /** On a server: how long the core stays without an app after its last work. That is no failure there. */
  restMs?: number;
  /** See `spawnDetached`. */
  before?: readonly string[];
}

/** Another app has taken the core over while this one was waiting for it. */
export class TakenError extends Error {}

/**
 * Whether something runs in the core that would be lost with it. The question goes to cores of any other version, so this
 * call has to stay as it is.
 */
async function isAtWork(link: Link): Promise<boolean> {
  const reply = await link.call("getTabStates", []);
  const states: unknown[] = reply.ok ? Object.values(reply.value ?? {}) : [];
  return states.some((one) => one === "working" || one === "background" || one === "attention");
}

export interface BackgroundEvents {
  receive: Receive;
  /** The core has failed, and with it everything that ran in it. */
  lost(): void;
  /** The core does not answer at all, or does not come to its end. Only the user can decide about the work in it. */
  hangs(problem: "silent" | "ending"): Promise<"wait" | "end">;
  /**
   * The core is one of another build, and something works in it. It is replaced when that has finished, or as soon as this
   * promise is fulfilled. Without this function nobody is asked.
   */
  busy?(): Promise<void>;
}

/** The core as the app sees it: starts it, or finds the one that has survived a failure of the app. See ADR-0003. */
export class Background {
  private link: Link | undefined;
  private starting: Promise<unknown> | undefined;
  private leaving = false;
  private readonly place: Place;

  constructor(
    place: Place,
    private readonly events: BackgroundEvents,
    /** After this time the user is asked. */
    private readonly patience = PATIENCE,
  ) {
    // The core is recognized by this folder in its command line.
    this.place = { ...place, dataDir: resolve(place.dataDir) };
  }

  /** `kept` means that the core has gone on without the app. */
  start(): Promise<{ state: AppState; kept: boolean }> {
    if (this.leaving) return Promise.reject(new Error(t().common.appCloses));
    const started = this.begin();
    this.starting = started;
    return started;
  }

  private async begin(): Promise<{ state: AppState; kept: boolean }> {
    const { dataDir, script, scripts } = this.place;
    // Drafts and the index of the conversations lie there.
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const build = await buildOf(script, scripts);
    let link = await this.join();
    if (link?.build !== build && (await isFromNewer(dataDir))) throw new Error(t().background.newer);
    if (link && (link.ending || link.build !== build)) {
      if (!link.ending) await this.untilQuiet(link);
      // It is already on its way out, or the app has been updated since then. The new core restores the conversations.
      const problem = await this.end(link);
      if (problem) {
        const message = t().background.lastFailed(problem.message);
        this.events.receive("problem", { message });
      }
      link = null;
    }
    const kept = link !== null;
    link ??= await this.launch(build);
    const state = await link.ask("state");
    this.link = link;
    link.closed.then(() => {
      this.link = undefined;
      if (!this.leaving) this.events.lost();
    });
    return { state, kept };
  }

  private async untilQuiet(link: Link): Promise<void> {
    if (!this.events.busy || !(await isAtWork(link))) return;
    let isDecided = false;
    const decided = this.events.busy().then(() => {
      isDecided = true;
    });
    while (!isDecided && (await isAtWork(link))) await Promise.race([decided, link.closed, pause(this.patience.look)]);
    const isGone = await within(link.closed, 0);
    if (isGone && (await staysServed(pipeOf(this.place.dataDir), DYING_MS))) throw new TakenError();
  }

  call(method: string, args: unknown[]): Promise<Reply> {
    return this.pass("page", method, args);
  }

  /** Also for the relay on a server, which passes on what the window there asks of the core itself. */
  pass(to: "page" | "core", method: string, args: unknown[]): Promise<Reply> {
    const reply = to === "page" ? this.link?.call(method, args) : this.link?.pass(to, method, args);
    return reply ?? Promise.resolve({ ok: false, error: t().background.notRunning });
  }

  /** Says something that needs no answer; without a core there is nobody to say it to. */
  tell<K extends Exclude<keyof Control, "state" | "placeOnDisk" | "quit">>(
    method: K,
    ...args: Parameters<Control[K]>
  ): void {
    this.link?.ask(method, ...args).catch((error: Error) => console.error(`${method}: ${error.message}`));
  }

  async placeOnDisk(projectId: string, path: string): Promise<string> {
    if (!this.link) throw new Error(t().background.notRunning);
    return this.link.ask("placeOnDisk", projectId, path);
  }

  /** The ordinary end: the core ends everything it has started and then itself. */
  async quit(): Promise<void> {
    this.leaving = true;
    // A core that is being started at this moment would stay behind without an app.
    await this.starting?.catch(() => undefined);
    const { dataDir } = this.place;
    const problem = this.link && (await this.end(this.link));
    // One that has failed leaves its key behind; one that could not be ended is found by it at the next start.
    if (!this.link && !(await staysServed(pipeOf(dataDir), DYING_MS))) removeKey(dataDir);
    if (problem) throw problem;
  }

  /** Returns what has gone wrong in the core at its end; it is gone all the same. Fails if it could not be ended. */
  private async end(link: Link): Promise<Error | null> {
    // A core that is gone has nothing left to end: Windows has ended its programs together with it.
    const ended = link.ask("quit").then(
      () => null,
      (error: Error) => (error instanceof LostError ? null : error),
    );
    while (!(await within(ended, this.patience.end))) {
      if ((await this.events.hangs("ending")) === "wait") continue;
      await this.kill();
      return null;
    }
    if (!(await within(link.closed, LAST_STEP_MS))) await this.kill();
    // One that has failed leaves its key behind.
    removeKey(this.place.dataDir);
    return ended;
  }

  /** Ends the core by force. If that fails, its key stays, so the next start finds it and asks again. */
  private async kill(): Promise<void> {
    const { dataDir } = this.place;
    const key = await readKey(dataDir);
    try {
      if (key) await endDetached(key.pid, dataDir);
    } catch (error) {
      throw new Error(t().background.notEnded(key?.pid, (error as Error).message));
    }
    removeKey(dataDir);
  }

  /** `null` if there is no core. */
  private async join(timeout = this.patience.answer): Promise<Link | null> {
    const { dataDir } = this.place;
    for (;;) {
      const key = await readKey(dataDir);
      if (!key) return null;
      try {
        return await Link.open(pipeOf(dataDir), key.secret, this.events.receive, timeout);
      } catch (error) {
        if (!(error instanceof SilentError)) throw error;
        if ((await this.events.hangs("silent")) === "end") await this.kill();
      }
    }
  }

  private async launch(build: string): Promise<Link> {
    const { dataDir, script, scripts, restMs, before } = this.place;
    const log = join(dataDir, "core.log");
    const child = spawnDetached(script, [dataDir, scripts, ...(restMs ? [String(restMs), "usual"] : [])], log, before);
    const failure = failureOf(child);
    const end = Date.now() + START_MS;
    while (Date.now() < end) {
      // It answers as soon as it has read the state.
      const link = await this.join(START_MS);
      if (link?.build === build && !link.ending) return link;
      if (link) throw new Error(t().background.another);
      const reason = failure();
      if (reason) throw new Error(t().background.notStarted(reason, log));
      await pause(TRY_AGAIN_MS);
    }
    child.kill();
    throw new Error(t().background.notInTime(log));
  }
}

/** Why the process is not there any more, if it is not. */
function failureOf(child: ChildProcess): () => string | undefined {
  let failure: string | undefined;
  child.once("error", (error) => {
    failure = error.message;
  });
  child.once("exit", (code) => {
    failure ??= t().background.exitCode(code);
  });
  return () => failure;
}
