import { t } from "@shared/texts";
import type { ChatReport, Limits, ReportLimit } from "@shared/types";
import { level, limitName, type UsagePart, usedNow } from "../limits";

/** A bar of the panel. */
export interface Meter {
  id: string;
  /** Gives the colour, the same as in the small bars. */
  part: UsagePart["id"];
  name: string;
  percent: number;
  level: UsagePart["level"];
  resetsAt: number | null;
}

const PARTS = { fiveHours: "five-hours", week: "week", extra: "week" } as const;

/** What the app has known before, until the agent answers or if it does not tell. */
function knownLimits(limits: Limits | undefined): ReportLimit[] {
  return [
    ...(limits?.fiveHour ? [{ kind: "fiveHours" as const, ...limits.fiveHour }] : []),
    ...(limits?.weekly ? [{ kind: "week" as const, ...limits.weekly }] : []),
  ];
}

/** All bars of the page about usage, the context at the end. */
export function metersOf(
  report: ChatReport | null,
  known: Limits | undefined,
  context: number | undefined,
  now: number,
): Meter[] {
  const limits = report?.limits.length ? report.limits : knownLimits(known);
  const meters = limits.map((limit): Meter => {
    const { kind, model, resetsAt } = limit;
    const percent = Math.min(100, Math.round(usedNow(limit, now)));
    const length = kind === "extra" ? t().usage.extra : limitName(kind, limit.minutes);
    const name = [length, model].filter(Boolean).join(" · ");
    const isOver = resetsAt !== null && resetsAt <= now;
    const id = `${kind} ${model ?? ""}`;
    return { id, part: PARTS[kind], name, percent, level: level(percent), resetsAt: isOver ? null : resetsAt };
  });
  if (context === undefined) return meters;
  const percent = Math.min(100, Math.round(context));
  const filled = { id: "context", part: "context" as const, name: t().usage.context, resetsAt: null };
  return [...meters, { ...filled, percent, level: level(percent) }];
}
