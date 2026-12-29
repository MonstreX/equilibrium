import type { ChatReport, ModelUse, ReportLimit } from "@shared/types";
import { codexWindows } from "./limits";

interface Snapshot {
  limitId?: string | null;
  limitName?: string | null;
  planType?: string | null;
}

export interface CodexRateLimits {
  rateLimits?: Snapshot | null;
  rateLimitsByLimitId?: Record<string, Snapshot | undefined> | null;
}

export interface CodexAccount {
  account?: { email?: string | null; planType?: string | null } | null;
}

interface CodexServerStatus {
  name: string;
  runtimeStatus?: string | null;
  authStatus?: string;
  toolsError?: string | null;
}

export interface CodexParts {
  limits?: CodexRateLimits;
  account?: CodexAccount;
  servers?: { data?: CodexServerStatus[] };
}

/** Tokens of the whole conversation, as Codex counts them. */
export interface CodexTokens {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens?: number;
  outputTokens: number;
}

/** The common limit has no name; those of single models are called by them. */
function limitsOf(snapshot: Snapshot): ReportLimit[] {
  const { limitId, limitName } = snapshot;
  const model = limitId && limitId !== "codex" ? { model: limitName ?? limitId } : {};
  const { fiveHour, weekly } = codexWindows(snapshot);
  return [
    ...(fiveHour ? [{ kind: "fiveHours" as const, ...fiveHour, ...model }] : []),
    ...(weekly ? [{ kind: "week" as const, ...weekly, ...model }] : []),
  ];
}

/** Codex counts the whole conversation, not its models, and what goes through the cache as input as well. */
function wholeUse(tokens: CodexTokens): ModelUse {
  const { inputTokens, cachedInputTokens: cacheRead, cacheWriteInputTokens: cacheWrite, outputTokens } = tokens;
  const input = Math.max(0, inputTokens - cacheRead - (cacheWrite ?? 0));
  return { input, output: outputTokens, cacheRead, cacheWrite };
}

const SERVER_STATES: Record<string, string> = {
  connected: "connected",
  authenticationRequired: "needs-auth",
  failed: "failed",
  cancelled: "failed",
  disabled: "disabled",
  starting: "pending",
  notStarted: "pending",
};

function serverState({ runtimeStatus, authStatus, toolsError }: CodexServerStatus): string {
  const state = runtimeStatus && SERVER_STATES[runtimeStatus];
  if (state) return state;
  if (authStatus === "notLoggedIn") return "needs-auth";
  return toolsError ? "failed" : "unknown";
}

/** What Codex tells for the panel. The panel does without the parts that failed. */
export function codexReport(
  { limits, account, servers }: CodexParts,
  tokens: CodexTokens | undefined,
): Omit<ChatReport, "problems"> {
  const { rateLimits, rateLimitsByLimitId } = limits ?? {};
  const common = rateLimitsByLimitId?.codex ?? rateLimits ?? {};
  const others = Object.entries(rateLimitsByLimitId ?? {}).flatMap(([id, one]) => (one && id !== "codex" ? [one] : []));
  return {
    email: account?.account?.email ?? undefined,
    plan: account?.account?.planType ?? common.planType ?? undefined,
    limits: [common, ...others].flatMap(limitsOf),
    models: tokens ? [wholeUse(tokens)] : [],
    servers: (servers?.data ?? []).map((server) => ({ name: server.name, status: serverState(server) })),
  };
}
