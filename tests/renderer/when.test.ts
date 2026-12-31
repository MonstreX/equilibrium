import { afterEach, expect, it } from "vitest";
import { shortWhen } from "../../src/renderer/when";
import { setLanguage } from "../../src/shared/texts";

const at = (year: number, month: number, day: number, hour: number, minute = 0) =>
  new Date(year, month - 1, day, hour, minute).getTime();
/** Some versions of Unicode write a narrow space there. */
const told = (time: number, now: number) => shortWhen(time, now).replace(/\s/g, " ");

afterEach(() => setLanguage("en"));

it("names today and yesterday by the calendar, not by the hours that have passed", () => {
  const now = at(2026, 12, 31, 0, 30);
  expect(told(at(2026, 12, 31, 0, 5), now)).toBe("today, 12:05 AM");
  expect(told(at(2026, 12, 30, 23, 55), now)).toBe("yesterday, 11:55 PM");
  expect(told(at(2026, 12, 29, 23, 59), now)).toBe("Dec 29, 11:59 PM");
});

it("names the year only of another one, and the time only of this one", () => {
  const now = at(2027, 1, 1, 12);
  expect(told(at(2026, 12, 31, 18, 31), now)).toBe("yesterday, 6:31 PM");
  expect(told(at(2026, 12, 28, 12, 5), now)).toBe("Dec 28, 2026");
});

it("does not call a time of tomorrow yesterday: the clock of another system may be ahead", () => {
  expect(told(at(2026, 5, 3, 1), at(2026, 5, 2, 23))).toBe("May 3, 1:00 AM");
});

it("speaks the language of the interface", () => {
  setLanguage("ru");
  expect(told(at(2026, 12, 30, 18, 31), at(2026, 12, 31, 9))).toBe("вчера, 18:31");
});
