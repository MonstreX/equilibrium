import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import type { RunResult } from "../env/exec";
import { TAB_VARIABLE, type TabProcesses } from "../env/host";
import { stopTab } from "../env/stop";
import { failure, gitFolder, gitWriting } from "./call";

/** Another program, mostly an agent, holds the repository for a moment. After the last of them git's message is shown. */
const TRY_AGAIN_MS = [500, 1200];

const isLocked = ({ stderr }: RunResult) => /Unable to create '.*\.lock': File exists/.test(stderr);
const wantsLogin = ({ stderr }: RunResult) =>
  /could not read (Username|Password)|Authentication failed|Permission denied \(|Host key verification failed/.test(
    stderr,
  );

interface WriteOptions {
  input?: string;
  /**
   * For what asks a server or runs hooks. Everything else goes to its end: in the middle of it the files would be a mixture
   * of two branches.
   */
  canStop?: boolean;
  /** Starts no hook, filter or login, and so needs no variables of a terminal: in WSL they take about a second. */
  isPlain?: boolean;
  /** Gets what git has said beside its output, such as the words of a server. */
  told?(text: string): void;
}

/** Runs one command of git that writes, and gives what it has printed. */
export type Write = (args: string[], options?: WriteOptions) => Promise<string>;

/** What is wanted for one folder, in the order it was asked for. */
interface Turn {
  last: Promise<unknown>;
  /** Stops what runs, if it can be stopped, and what waits. */
  stop: AbortController;
}

/** Waits for what runs in the repository, or until it is stopped itself. */
const waited = (before: Promise<unknown>, signal: AbortSignal): Promise<void> =>
  new Promise((done, fail) => {
    const stopped = () => fail(new Error(t().git.stopped));
    if (signal.aborted) return stopped();
    signal.addEventListener("abort", stopped);
    void before.then(() => {
      signal.removeEventListener("abort", stopped);
      done();
    });
  });

/** The only way to change a repository (ADR-0021). Locks of git are never taken away from others, nor deleted. */
export class GitWriter {
  private readonly turns = new Map<string, Turn>();
  /** The end of all that was begun in a repository: two projects may lie in the same one. */
  private readonly repositories = new Map<string, Promise<unknown>>();

  constructor(private readonly jobs: Pick<TabProcesses, "ready" | "add" | "stop" | "release">) {}

  /** Does something that may take several commands; nothing else of the app writes in this repository meanwhile. */
  async run<T>(env: EnvId, path: string, action: (write: Write) => Promise<T>): Promise<T> {
    // Before anything is waited for: the order of the calls counts, and a Stop has to find this one at once.
    const place = `${env} ${path}`;
    const before = this.turns.get(place);
    const stop = before?.stop ?? new AbortController();
    const mine = (async () => {
      await before?.last.catch(() => undefined);
      const repository = await this.repositoryOf(env, path);
      return this.alone(repository, stop.signal, () =>
        action((args, options) => this.write(env, path, args, options ?? {}, stop.signal)),
      );
    })();
    const turn = { last: mine, stop };
    this.turns.set(place, turn);
    try {
      return await mine;
    } finally {
      if (this.turns.get(place) === turn) this.turns.delete(place);
    }
  }

  private alone<T>(repository: string, signal: AbortSignal, action: () => Promise<T>): Promise<T> {
    const before = this.repositories.get(repository) ?? Promise.resolve();
    const mine = waited(before, signal).then(action);
    // Who was stopped while waiting is done sooner than what they have waited for.
    const last: Promise<unknown> = Promise.allSettled([before, mine]).then(() => {
      if (this.repositories.get(repository) === last) this.repositories.delete(repository);
    });
    this.repositories.set(repository, last);
    return mine;
  }

  /** Comes back when nothing runs any more. Whoever has asked for it hears of the end by the failure of their own call. */
  async stop(env: EnvId, path: string): Promise<void> {
    const place = `${env} ${path}`;
    const turn = this.turns.get(place);
    if (!turn) return;
    // What is wanted from now on is not stopped with it, but still waits for its end.
    const next = { last: turn.last, stop: new AbortController() };
    this.turns.set(place, next);
    turn.stop.abort();
    await turn.last.catch(() => undefined);
    if (this.turns.get(place) === next) this.turns.delete(place);
  }

  private async write(env: EnvId, path: string, args: string[], options: WriteOptions, signal: AbortSignal) {
    const attempt = () =>
      options.canStop
        ? this.stoppable(env, path, args, options.input, signal)
        : gitWriting(env, path, args, { input: options.input, login: !options.isPlain });
    const goOn = () => {
      if (signal.aborted) throw new Error(t().git.stopped);
    };
    goOn();
    let result = await attempt();
    for (const wait of TRY_AGAIN_MS) {
      if (!isLocked(result)) break;
      await pause(wait);
      goOn();
      result = await attempt();
    }
    // It may have been ready just before it was stopped.
    if (result.code === 0) {
      options.told?.(result.stderr);
      return result.stdout;
    }
    goOn();
    const { message } = failure(result);
    if (isLocked(result)) throw new Error(t().git.locked(message));
    throw new Error(wantsLogin(result) ? t().git.loginNeeded(message) : message);
  }

  /** What git starts, such as hooks with programs of their own, is ended together with it, as the programs of a tab are. */
  private async stoppable(
    env: EnvId,
    path: string,
    args: string[],
    input: string | undefined,
    signal: AbortSignal,
  ): Promise<RunResult> {
    const id = `git-${randomUUID()}`;
    await this.jobs.ready();
    let ending: Promise<void> | undefined;
    const stop = () => {
      ending = stopTab(this.jobs, id);
    };
    try {
      return await gitWriting(env, path, args, {
        ...{ input, login: true },
        vars: { [TAB_VARIABLE]: id },
        started: ({ pid }) => {
          if (pid) this.jobs.add(id, pid);
          if (signal.aborted) stop();
          else signal.addEventListener("abort", stop);
        },
      });
    } finally {
      signal.removeEventListener("abort", stop);
      await ending;
      // Helpers of git that stay for the next command go on.
      this.jobs.release(id);
    }
  }

  private async repositoryOf(env: EnvId, path: string): Promise<string> {
    const folder = await gitFolder(env, path);
    if (!folder) throw new Error(t().git.noRepository(path));
    return `${env} ${folder}`;
  }
}
