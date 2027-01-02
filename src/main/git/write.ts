import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import type { RunResult } from "../env/exec";
import { TAB_VARIABLE, type TabProcesses } from "../env/host";
import { stopTab } from "../env/stop";
import { failure, gitFolder, gitWriting } from "./call";
import { gitBranches } from "./git";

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
}

/** Runs one command of git that writes, and gives what it has printed. */
export type Write = (args: string[], options?: WriteOptions) => Promise<string>;

/** One after another in each repository. */
interface Turn {
  last: Promise<unknown>;
  /** Stops what runs, if it can be stopped, and what waits. */
  stop: AbortController;
}

/** The only way to change a repository (ADR-0021). Locks of git are never taken away from others, nor deleted. */
export class GitWriter {
  private readonly turns = new Map<string, Turn>();

  constructor(private readonly jobs: Pick<TabProcesses, "ready" | "add" | "stop" | "release">) {}

  /** Does something that may take several commands; nothing else of the app writes in this repository meanwhile. */
  async run<T>(env: EnvId, path: string, action: (write: Write) => Promise<T>): Promise<T> {
    const key = await this.keyOf(env, path);
    const before = this.turns.get(key);
    const stop = before?.stop ?? new AbortController();
    const mine = (async () => {
      await before?.last.catch(() => undefined);
      return action((args, options) => this.write(env, path, args, options ?? {}, stop.signal));
    })();
    const turn = { last: mine, stop };
    this.turns.set(key, turn);
    try {
      return await mine;
    } finally {
      if (this.turns.get(key) === turn) this.turns.delete(key);
    }
  }

  /** Comes back when nothing runs any more. Whoever has asked for it hears of the end by the failure of their own call. */
  async stop(env: EnvId, path: string): Promise<void> {
    const key = await this.keyOf(env, path);
    const turn = this.turns.get(key);
    if (!turn) return;
    // What is wanted from now on is not stopped with it, but still waits for its end.
    this.turns.set(key, { last: turn.last, stop: new AbortController() });
    turn.stop.abort();
    await turn.last.catch(() => undefined);
  }

  private async write(env: EnvId, path: string, args: string[], options: WriteOptions, signal: AbortSignal) {
    const attempt = () =>
      options.canStop
        ? this.stoppable(env, path, args, options.input, signal)
        : gitWriting(env, path, args, { input: options.input });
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
    if (result.code === 0) return result.stdout;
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
        input,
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

  private async keyOf(env: EnvId, path: string): Promise<string> {
    const folder = await gitFolder(env, path);
    if (!folder) throw new Error(t().git.noRepository(path));
    return `${env} ${folder}`;
  }
}

/** Git itself refuses if uncommitted changes would be lost; its message reaches the user. */
export async function gitCheckout(writer: GitWriter, env: EnvId, path: string, branch: string): Promise<void> {
  if (!(await gitBranches(env, path)).includes(branch)) throw new Error(t().git.noBranch(branch));
  await writer.run(env, path, (write) => write(["switch", "--no-guess", branch]));
}
