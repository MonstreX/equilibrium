import { distroOf } from "@shared/env";
import type { EnvId } from "@shared/types";
import { runningDistros } from "../env/run";

/** What goes on for the list of conversations, so that the window can stop it. */
export class Searches {
  private readonly running = new Map<AbortController, EnvId>();

  async run<T>(env: EnvId, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const own = new AbortController();
    this.running.set(own, env);
    try {
      return await work(own.signal);
    } finally {
      this.running.delete(own);
    }
  }

  /** In one system or in all. */
  stop(env?: EnvId): void {
    for (const [own, where] of this.running) if (env === undefined || env === where) own.abort();
  }
}

/** WSL ends a system by itself when nothing works in it, and every look into it starts it again. */
export async function isAwake(env: EnvId): Promise<boolean> {
  const distro = distroOf(env);
  return distro === null || (await runningDistros()).includes(distro);
}
