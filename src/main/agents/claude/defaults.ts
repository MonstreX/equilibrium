import { type Query, query } from "@anthropic-ai/claude-agent-sdk";
import type { AgentStart } from "../../chat/agent";
import { type SettingsReader, spawnClaude } from "./process";
import { claudeCommand } from "./program";

const ANSWER_MS = 20_000;
/** The login or the plan behind a profile may change. */
const KEEP_MS = 3_600_000;

type Efforts = ReadonlyMap<string, string>;

/** By environment and profile: the defaults depend on the plan of the account. */
const known = new Map<string, { asked: Promise<Efforts>; until: number }>();

/**
 * The effort each model works with if nobody chooses one. Claude Code tells only what is in force, so a second process
 * without the settings of the user is asked for one model after the other. It gets no message and costs nothing.
 */
export function defaultEfforts(start: Pick<AgentStart, "env" | "path" | "profile">): Promise<Efforts> {
  const key = `${start.env}|${start.profile}`;
  const last = known.get(key);
  if (last && Date.now() < last.until) return last.asked;
  const asked = ask(start);
  known.set(key, { asked, until: Date.now() + KEEP_MS });
  // Without an answer nothing is marked, and the next chat asks again.
  asked.catch(() => known.delete(key));
  return asked;
}

async function ask({ env, path, profile }: Parameters<typeof defaultEfforts>[0]): Promise<Efforts> {
  let finish: () => void = () => undefined;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const next = async () => {
    await finished;
    return { done: true as const, value: undefined };
  };
  const asked = query({
    // No message ever comes; the end of the messages would end the process.
    prompt: { [Symbol.asyncIterator]: () => ({ next }) },
    options: {
      cwd: path,
      pathToClaudeCodeExecutable: claudeCommand(env),
      // Without the mark of a tab: other chats wait for the answer too, and closing the first must not end it.
      spawnClaudeCodeProcess: spawnClaude({ env, profile, vars: {} }),
      settingSources: [],
      // The servers of the user need not start a second time for this.
      strictMcpConfig: true,
      persistSession: false,
    },
  });
  const timer = setTimeout(() => asked.close(), ANSWER_MS);
  try {
    return await readEfforts(asked);
  } finally {
    clearTimeout(timer);
    finish();
    asked.close();
  }
}

async function readEfforts(asked: Query): Promise<Efforts> {
  const { models } = await asked.initializationResult();
  const efforts = new Map<string, string>();
  for (const { value } of models) {
    await asked.setModel(value);
    const effort = (await (asked as SettingsReader).getSettings?.())?.applied?.effort;
    if (effort) efforts.set(value, effort);
  }
  return efforts;
}
