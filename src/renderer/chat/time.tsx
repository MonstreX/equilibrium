import { perLanguage } from "@shared/texts";
import { isRun, type Shown } from "./groups";

const format = (options: Intl.DateTimeFormatOptions) =>
  perLanguage((language) => new Intl.DateTimeFormat(language, options));
const short = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" } as const;
const thisYear = format(short);
const otherYear = format({ ...short, year: "numeric" });
const longDay = format({ dateStyle: "long" });
const whole = format({ dateStyle: "long", timeStyle: "medium" });

const iso = (at: number) => new Date(at).toISOString();

/** The first thing said on every day, by its number, with its time. What has no time belongs to the day before it. */
export function daysOf(shown: Shown[]): Map<string, number> {
  const days = new Map<string, number>();
  let before = "";
  for (const one of shown) {
    const at = isRun(one) ? one.items.find((item) => item.at !== undefined)?.at : one.at;
    if (at === undefined) continue;
    const day = new Date(at).toDateString();
    if (day !== before) days.set(one.id, at);
    before = day;
  }
  return days;
}

export function DayLine({ at }: { at: number }) {
  return (
    <p className="day-line">
      <time dateTime={iso(at)}>{longDay().format(at)}</time>
    </p>
  );
}

/** When a message was said, with its day; nothing is shown if nobody knows the time. */
export function Said({ at }: { at: number | undefined }) {
  if (at === undefined) return null;
  const isThisYear = new Date(at).getFullYear() === new Date().getFullYear();
  return (
    <time className="said" dateTime={iso(at)} title={whole().format(at)}>
      {(isThisYear ? thisYear : otherYear)().format(at)}
    </time>
  );
}
