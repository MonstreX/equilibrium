import { perLanguage, t } from "@shared/texts";
import type { Limits, LimitWindow } from "@shared/types";

/** Older numbers are shown paler; the hint tells their time. */
const OLD_MS = 15 * 60_000;

const time = perLanguage((language) => new Intl.DateTimeFormat(language, { timeStyle: "short" }));
const dayAndTime = perLanguage(
  (language) =>
    new Intl.DateTimeFormat(language, { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }),
);

export interface UsagePart {
  id: "five-hours" | "week" | "context";
  percent: number;
  level: "normal" | "high" | "full";
}

export function level(percent: number): UsagePart["level"] {
  if (percent >= 90) return "full";
  return percent >= 75 ? "high" : "normal";
}

const inUnits = (unit: "minute" | "hour" | "day") =>
  perLanguage((language) => new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" }));
const inMinutes = inUnits("minute");
const hours = inUnits("hour");
const days = inUnits("day");
const USUAL = { fiveHours: 5 * 60, week: 7 * 24 * 60 };

/** What a limit is called: agents may have limits of other lengths than the usual ones. */
export function limitName(kind: keyof typeof USUAL, minutes: number | undefined): string {
  if (!minutes || minutes === USUAL[kind]) return t().usage[kind];
  if (minutes >= 48 * 60) return days().format(Math.round(minutes / 60 / 24));
  const whole = Math.round(minutes / 60);
  // Agents may be a minute or two beside the hour.
  const isWhole = whole > 0 && Math.abs(minutes - whole * 60) <= 5;
  return isWhole ? hours().format(whole) : inMinutes().format(minutes);
}

/** A window whose end has passed starts again from zero. */
export function usedNow({ usedPercent, resetsAt }: LimitWindow, now: number): number {
  return resetsAt !== null && resetsAt <= now ? 0 : usedPercent;
}

/** The known numbers, always in the same order. */
export function usageParts(limits: Limits | undefined, context: number | undefined, now: number): UsagePart[] {
  const used = (window: LimitWindow | undefined) => window && usedNow(window, now);
  const numbers: [UsagePart["id"], number | undefined][] = [
    ["five-hours", used(limits?.fiveHour)],
    ["week", used(limits?.weekly)],
    ["context", context],
  ];
  return numbers.flatMap(([id, number]) => {
    if (number === undefined) return [];
    const percent = Math.min(100, Math.round(number));
    return [{ id, percent, level: level(percent) }];
  });
}

export function isOld(limits: Limits, now: number): boolean {
  return now - limits.updatedAt > OLD_MS;
}

/** Today the time is enough, another day has to be named. */
export function resetTime(resetsAt: number, now: number): string {
  const sameDay = new Date(resetsAt).toDateString() === new Date(now).toDateString();
  return (sameDay ? time() : dayAndTime()).format(resetsAt);
}

/** How old the numbers are. */
export const limitsTime = ({ updatedAt }: Limits): string => t().usage.asOf(dayAndTime().format(updatedAt));

/** The hint: whose numbers these are, when each limit is reset and how old the numbers are. */
export function usageHint(
  account: string | undefined,
  limits: Limits | undefined,
  context: number | undefined,
): string {
  const line = (name: string, window: LimitWindow | undefined) => {
    if (!window) return [];
    const reset = window.resetsAt === null ? "" : t().usage.resets(dayAndTime().format(window.resetsAt));
    return [`${name}: ${Math.round(window.usedPercent)}%${reset}`];
  };
  return [
    ...(account ? [t().usage.account(account)] : []),
    ...line(limitName("fiveHours", limits?.fiveHour?.minutes), limits?.fiveHour),
    ...line(limitName("week", limits?.weekly?.minutes), limits?.weekly),
    ...(context === undefined ? [] : [`${t().usage.context}: ${Math.round(context)}%`]),
    ...(limits ? [limitsTime(limits)] : []),
  ].join("\n");
}
