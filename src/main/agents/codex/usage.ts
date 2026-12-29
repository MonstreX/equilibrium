import { t } from "@shared/texts";
import type { Account, AccountStatus } from "@shared/types";
import type { Usage } from "../../accounts/limits";
import { codexLimits } from "./limits";
import { askCodex } from "./server";

interface RateLimits {
  rateLimits: unknown;
  rateLimitsByLimitId?: Record<string, unknown> | null;
}

interface CodexAccount {
  type: string;
  email?: string | null;
  planType?: string | null;
}

/** Asks Codex for the limits. This does not use the model. */
export async function readCodexUsage({ env, dir, name }: Account): Promise<Usage> {
  const failed = (reason: string) => new Error(t().accounts.limitsFailed(name, reason));
  const answer = await askCodex({ env, profile: dir }, (server) =>
    server.request<RateLimits>("account/rateLimits/read"),
  ).catch((error: Error) => {
    throw failed(error.message);
  });
  const usage = codexLimits(answer.rateLimitsByLimitId?.codex ?? answer.rateLimits);
  if (!usage) throw failed("");
  return usage;
}

export async function readCodexStatus({ id, env, dir }: Account): Promise<AccountStatus> {
  const { account } = await askCodex({ env, profile: dir }, (server) =>
    server.request<{ account: CodexAccount | null }>("account/read"),
  );
  if (!account) return { accountId: id, loggedIn: false };
  const plan = account.type === "apiKey" ? t().accounts.apiKey : account.planType;
  return { accountId: id, loggedIn: true, email: account.email ?? undefined, plan: plan ?? undefined };
}
