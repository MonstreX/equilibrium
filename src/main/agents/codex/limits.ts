import type { Limits, LimitWindow } from "@shared/types";

type Windows = Pick<Limits, "fiveHour" | "weekly">;

const DAY_MINUTES = 24 * 60;

function readWindow(window: unknown): Windows {
  const { usedPercent, windowDurationMins, resetsAt } = (window ?? {}) as Record<string, number | null>;
  if (typeof usedPercent !== "number") return {};
  const length = windowDurationMins ? { minutes: windowDurationMins } : {};
  const limit: LimitWindow = { usedPercent, resetsAt: resetsAt ? resetsAt * 1000 : null, ...length };
  return (windowDurationMins ?? 0) > DAY_MINUTES ? { weekly: limit } : { fiveHour: limit };
}

/** Instructions and tools fill this much of every conversation; Codex does not count them in its own window. */
const BASELINE = 12_000;

/** How much of the context is filled, 0-100, as Codex itself shows it in a terminal. */
export function codexContext(tokens: number, size: number): number {
  if (size <= BASELINE) return 100;
  return Math.min(100, Math.max(0, ((tokens - BASELINE) / (size - BASELINE)) * 100));
}

const fullest = ({ fiveHour, weekly }: Windows): number => (fiveHour ?? weekly)?.usedPercent ?? 0;

/** Which window is which can only be seen by its length. */
export function codexWindows(snapshot: unknown): Windows {
  const { primary, secondary } = (snapshot ?? {}) as Record<string, unknown>;
  const both = [readWindow(primary), readWindow(secondary)];
  // Two long ones are possible. The one that is reached first counts then.
  both.sort((a, b) => fullest(a) - fullest(b));
  return { ...both[0], ...both[1] };
}

/** The common limits as Codex tells them. */
export function codexLimits(snapshot: unknown): Windows | null {
  const { limitId } = (snapshot ?? {}) as Record<string, unknown>;
  // Some models have limits of their own next to the common one.
  if (limitId !== undefined && limitId !== null && limitId !== "codex") return null;
  const found = codexWindows(snapshot);
  return found.fiveHour || found.weekly ? found : null;
}
