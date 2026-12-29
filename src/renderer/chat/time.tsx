import { perLanguage } from "@shared/texts";
import { isRun, type Shown } from "./groups";

const format = (options: Intl.DateTimeFormatOptions) =>
  perLanguage((language) => new Intl.DateTimeFormat(language, options));
const clock = format({ timeStyle: "short" });
const shortDay = format({ day: "numeric", month: "numeric" });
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

/** When a message was said. The day is left out where a line above tells it; nothing is shown if nobody knows the time. */
export function Said({ at }: { at: number | undefined }) {
  if (at === undefined) return null;
  return (
    <time className="said" dateTime={iso(at)} title={whole().format(at)}>
      <span className="said__day">{shortDay().format(at)}</span>
      <span>{clock().format(at)}</span>
    </time>
  );
}
