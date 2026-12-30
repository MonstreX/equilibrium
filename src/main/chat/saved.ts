import { randomUUID } from "node:crypto";
import { t } from "@shared/texts";
import type { SideAnswer } from "@shared/types";
import { TAB_VARIABLE, type TabProcesses } from "../env/host";
import { stopTab } from "../env/stop";
import type { AgentStart, ChatProvider } from "./agent";

export type SavedStart = Omit<AgentStart, "resume" | "copy" | "options">;
/** A saved conversation, and the profile of the account that is asked. */
export type SavedConversation = Pick<SavedStart, "env" | "path" | "profile" | "sessionId">;

/** For what fails beside the answer, also when nobody waits for it any more. */
export type Tell = (problem: string) => void;

/** Something that can only fail, to be waited for beside the answer. */
function breaker(): { broken: Promise<never>; fail(error: unknown): void } {
  let fail: (error: unknown) => void = () => undefined;
  const broken = new Promise<never>((_, reject) => {
    fail = reject;
  });
  // It may fail when nobody waits any more.
  broken.catch(() => undefined);
  return { broken, fail: (error) => fail(error) };
}

/** An agent with a copy of the conversation that is not saved. */
async function askCopy(
  provider: ChatProvider,
  start: SavedStart,
  question: string,
  signal: AbortSignal,
): Promise<SideAnswer> {
  const { broken, fail } = breaker();
  const ended = (problem?: string | Error) =>
    fail(problem instanceof Error ? problem : new Error(problem || t().agents.ended(provider.name)));
  const ignore = () => undefined;
  const agent = provider.start(
    { ...start, resume: true, copy: true, options: {} },
    { item: ignore, info: ignore, taken: ignore, reset: ignore, limits: ignore, ended },
  );
  try {
    return await Promise.race([agent.aside({ question, history: [] }, signal), broken]);
  } finally {
    agent.close();
  }
}

type SavedJobs = Pick<TabProcesses, "ready" | "add" | "stop">;

/** Asks agents of saved conversations; none of them outlives the app. */
export class SavedAsks {
  private readonly running = new Map<AbortController, Promise<unknown>>();
  private closing = false;

  constructor(private readonly jobs: SavedJobs) {}

  async ask(
    provider: ChatProvider,
    saved: SavedConversation,
    question: string,
    signal: AbortSignal,
    tell: Tell,
  ): Promise<SideAnswer> {
    if (this.closing) throw new Error(t().common.appCloses);
    const own = new AbortController();
    const asked = askSaved(this.jobs, provider, saved, question, AbortSignal.any([signal, own.signal]), tell);
    this.running.set(own, asked);
    try {
      return await asked;
    } finally {
      this.running.delete(own);
    }
  }

  async closeAll(): Promise<void> {
    this.closing = true;
    for (const own of this.running.keys()) own.abort(new Error(t().common.appCloses));
    await Promise.allSettled(this.running.values());
  }
}

/** The conversation stays as it is, also while it goes on somewhere else. */
async function askSaved(
  jobs: SavedJobs,
  provider: ChatProvider,
  saved: SavedConversation,
  question: string,
  signal: AbortSignal,
  tell: Tell,
): Promise<SideAnswer> {
  const id = randomUUID();
  await jobs.ready();
  signal.throwIfAborted();
  const start: SavedStart = {
    ...saved,
    vars: { [TAB_VARIABLE]: id },
    started: ({ pid }) => {
      if (pid) jobs.add(id, pid);
    },
  };
  const { broken, fail } = breaker();
  const stopped = () => fail(signal.reason);
  signal.addEventListener("abort", stopped, { once: true });
  try {
    const asked = provider.askSaved?.(start, question, signal, tell) ?? askCopy(provider, start, question, signal);
    // The end of the processes makes it fail once more after the user has given up.
    asked.catch(() => undefined);
    return await Promise.race([asked, broken]);
  } finally {
    signal.removeEventListener("abort", stopped);
    await stopTab(jobs, id);
  }
}
