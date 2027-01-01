import type { AccountInfo, McpServerStatus, SDKControlGetUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import type { ChatReport, ReportLimit } from "@shared/types";

/** The method that tells it is an experiment, so any part of the answer may be missing one day. */
export type ClaudeUsage = Partial<SDKControlGetUsageResponse>;

export interface ClaudeParts {
  usage?: ClaudeUsage;
  account?: AccountInfo;
  servers?: McpServerStatus[];
}

interface Window {
  utilization: number | null;
  utilization_precise?: number | null;
  resets_at?: string | null;
}

function limit(kind: ReportLimit["kind"], window: Window | null | undefined, model?: string): ReportLimit[] {
  const usedPercent = window?.utilization_precise ?? window?.utilization;
  if (typeof usedPercent !== "number") return [];
  const resetsAt = Date.parse(window?.resets_at ?? "") || null;
  return [{ kind, usedPercent, resetsAt, ...(model ? { model } : {}) }];
}

interface ContextUsage {
  totalTokens: number;
  rawMaxTokens: number;
  percentage: number;
}

/** Of the whole window of the model. `percentage` is of the part after which Claude Code compacts the conversation. */
export function contextPercent({ totalTokens, rawMaxTokens, percentage }: ContextUsage): number {
  return Math.min(100, rawMaxTokens > 0 ? (totalTokens / rawMaxTokens) * 100 : percentage);
}

function limitsOf(windows: ClaudeUsage["rate_limits"]): ReportLimit[] {
  if (!windows) return [];
  const { model_scoped: scoped, seven_day_opus: opus, seven_day_sonnet: sonnet, extra_usage: extra } = windows;
  const byModel = scoped?.length
    ? scoped.flatMap((window) => limit("week", window, window.display_name))
    : [...limit("week", opus, "Opus"), ...limit("week", sonnet, "Sonnet")];
  return [
    ...limit("fiveHours", windows.five_hour),
    ...limit("week", windows.seven_day),
    ...byModel,
    ...(extra?.is_enabled ? limit("extra", extra) : []),
  ];
}

function sessionOf(session: ClaudeUsage["session"]): Pick<ChatReport, "session" | "models"> {
  if (!session) return { models: [] };
  return {
    session: {
      costUsd: session.total_cost_usd,
      answerMs: session.total_api_duration_ms,
      wholeMs: session.total_duration_ms,
      linesAdded: session.total_lines_added,
      linesRemoved: session.total_lines_removed,
    },
    models: Object.entries(session.model_usage ?? {}).map(([name, used]) => ({
      name,
      input: used.inputTokens,
      output: used.outputTokens,
      cacheRead: used.cacheReadInputTokens,
      cacheWrite: used.cacheCreationInputTokens,
      costUsd: used.costUSD,
    })),
  };
}

/** What Claude Code tells for the panel. Each part comes by itself, and the panel does without those that failed. */
export function claudeReport({ usage, account, servers }: ClaudeParts): Omit<ChatReport, "problems"> {
  return {
    email: account?.email,
    organization: account?.organization,
    plan: usage?.subscription_type ?? account?.subscriptionType,
    limits: limitsOf(usage?.rate_limits),
    ...sessionOf(usage?.session),
    servers: Array.isArray(servers) ? servers.map(({ name, status }) => ({ name, status })) : [],
  };
}
