import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { AgentStart } from "../../chat/agent";
import { type AgentProcess, spawnIn } from "../../env/run";

/** The library has this method, but its types leave it out; an older program does not answer it. */
export interface SettingsReader {
  getSettings?(): Promise<{
    applied?: { model?: string; effort?: string | null };
    effective?: { model?: string };
  }>;
}

/**
 * The same is true of this one, which stands behind `/btw`. A `synthetic` response is not from the model: Claude Code
 * itself tells what went wrong.
 */
export interface SideAsker {
  askSideQuestion?(
    question: string,
    options: { history: { question: string; response: string }[]; signal: AbortSignal },
  ): Promise<{ response: string; synthetic?: boolean; unfinished?: boolean } | null>;
}

/** This one the library has as well without telling of it. `false`: Claude Code has begun with the message. */
export interface QueueKeeper {
  cancelAsyncMessage?(uuid: string): Promise<boolean>;
}

/** How the library starts Claude Code: in the environment of the project and with the profile of the account. */
export function spawnClaude(
  { env, profile, vars }: Pick<AgentStart, "env" | "profile" | "vars">,
  started?: (child: AgentProcess) => void,
): NonNullable<Options["spawnClaudeCodeProcess"]> {
  return ({ command, args, cwd, env: wanted, signal }) => {
    // Inside WSL only what the library adds itself may be passed on.
    const added = Object.entries(wanted).filter(([key, value]) => process.env[key] !== value);
    const all = { ...Object.fromEntries(added), CLAUDE_CONFIG_DIR: profile, ...vars };
    const child = spawnIn({ env, command, args, cwd, signal, vars: all });
    started?.(child);
    return child;
  };
}
