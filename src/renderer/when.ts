import { perLanguage } from "@shared/texts";

const format = (options: Intl.DateTimeFormatOptions) =>
  perLanguage((language) => new Intl.DateTimeFormat(language, options));
const clock = format({ timeStyle: "short" });
const inThisYear = format({ day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const longAgo = format({ dateStyle: "medium" });
const whole = format({ dateStyle: "long", timeStyle: "short" });
const near = perLanguage((language) => new Intl.RelativeTimeFormat(language, { numeric: "auto" }));

/** Days of the calendar, not of 24 hours: a change of the clock must not move them. */
function daysBefore(at: number, now: number): number {
  const midnight = (time: number) => {
    const date = new Date(time);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  };
  return Math.round((midnight(now) - midnight(at)) / 86_400_000);
}

/** When something was, as short as it can be told: the narrow column of a list has no room for more. */
export function shortWhen(at: number, now: number): string {
  const days = daysBefore(at, now);
  if (days === 0 || days === 1) return `${near().format(-days, "day")}, ${clock().format(at)}`;
  const isThisYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return (isThisYear ? inThisYear() : longAgo()).format(at);
}

export const clockTime = (at: number): string => clock().format(at);
export const wholeWhen = (at: number): string => whole().format(at);
