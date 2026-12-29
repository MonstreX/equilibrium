import { tmpdir } from "node:os";
import { isHost } from "@shared/env";
import { t } from "@shared/texts";
import type { Account, AccountStatus, LimitWindow } from "@shared/types";
import { z } from "zod";
import type { Usage } from "../../accounts/limits";
import type { RunResult } from "../../env/exec";
import { runAgent } from "../../env/run";
import { claudeCommand } from "./program";

const TIMEOUT = 45_000;

const usageLine = z.object({
  usage_report: z.object({
    rate_limits: z.object({
      limits: z.array(z.object({ kind: z.string(), percent: z.number(), resets_at: z.string().nullish() })),
    }),
  }),
});

const statusReply = z.object({
  loggedIn: z.boolean(),
  email: z.string().nullish(),
  subscriptionType: z.string().nullish(),
});

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Finds the limits in what `claude -p --output-format stream-json` prints for `/usage`. */
export function parseUsage(output: string): Usage | null {
  for (const line of output.split("\n")) {
    const parsed = usageLine.safeParse(parseJson(line));
    if (!parsed.success) continue;
    const { limits } = parsed.data.usage_report.rate_limits;
    const window = (kind: string): LimitWindow | undefined => {
      const limit = limits.find((item) => item.kind === kind);
      if (!limit) return undefined;
      return { usedPercent: limit.percent, resetsAt: limit.resets_at ? Date.parse(limit.resets_at) : null };
    };
    return { fiveHour: window("session"), weekly: window("weekly_all") };
  }
  return null;
}

function runClaude({ env, dir }: Account, args: string[], input = ""): Promise<RunResult> {
  return runAgent(
    // A neutral folder: rules and settings of a project must not take part.
    { env, command: claudeCommand(env), args, cwd: isHost(env) ? tmpdir() : "/", vars: { CLAUDE_CONFIG_DIR: dir } },
    input,
    TIMEOUT,
  );
}

/** Asks Claude Code for the limits. This does not use the model and leaves no conversation behind. */
export async function readUsage(account: Account): Promise<Usage> {
  const args = ["-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence"];
  const quick = ["--strict-mcp-config", "--settings", '{"disableAllHooks":true}'];
  const { stdout, stderr } = await runClaude(account, [...args, ...quick], "/usage");
  const usage = parseUsage(stdout);
  if (!usage) throw new Error(t().accounts.limitsFailed(account.name, stderr.slice(0, 300)));
  return usage;
}

export async function readStatus(account: Account): Promise<AccountStatus> {
  const { stdout, stderr } = await runClaude(account, ["auth", "status"]);
  const parsed = statusReply.safeParse(parseJson(stdout));
  if (!parsed.success)
    return { accountId: account.id, loggedIn: false, error: stderr.slice(0, 300) || t().accounts.noAnswer };
  const { loggedIn, email, subscriptionType } = parsed.data;
  return { accountId: account.id, loggedIn, email: email ?? undefined, plan: subscriptionType ?? undefined };
}
