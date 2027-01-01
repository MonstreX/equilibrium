import type { Language } from "./types";

/** Where the app comes from. */
export const HOME_PAGE = "https://github.com/MonstreX/equilibrium";
/** Its releases. The interface of GitHub for programs is no good for this: it answers each address 60 times an hour, whoever shares it. */
export const RELEASES = `${HOME_PAGE}/releases`;

/** The file in every release that tells what is new in it. The app has that of its own version in `resources`. */
export const NOTES_FILE = "whats-new.json";

export type Translated = Record<Language, string>;

export const NEWS = ["new", "better", "fixed"] as const;

export interface NewsSection {
  kind: (typeof NEWS)[number];
  points: Translated[];
}

/** What is new in a version, in a format of our own (ADR-0013). */
export interface ReleaseNotes {
  version: string;
  /** The day of the publication, as `2026-12-29`. */
  date: string;
  /** The version in one sentence. */
  title?: Translated;
  sections: NewsSection[];
}

export interface ReleaseFile {
  /** Which copies of the app take it, such as `windows-x64`. */
  for: string;
  name: string;
  url: string;
  size: number;
  /** The size of what is in it. */
  unpacked: number;
  sha256: string;
}

export interface Release {
  version: string;
  /** Its page for people. */
  page: string;
  /** `null` if the release does not tell it, or not in a way this version understands. */
  notes: ReleaseNotes | null;
  /** What this copy of the app takes to update itself; `null` if there is no such file, or it cannot do that. */
  file: ReleaseFile | null;
}

export const UPDATE_PERIODS = ["day", "week", "month", "never"] as const;
export type UpdatePeriod = (typeof UPDATE_PERIODS)[number];

const DAY_MS = 86_400_000;
const PERIOD_MS: Record<UpdatePeriod, number> = {
  day: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
  never: Number.POSITIVE_INFINITY,
};

/** Whether it is time to ask by itself. A last check in the future means that the clock was wrong. */
export function isDue(period: UpdatePeriod, checkedAt: number, now: number): boolean {
  if (period === "never") return false;
  return checkedAt > now || now - checkedAt >= PERIOD_MS[period];
}

export interface UpdateState {
  /**
   * `idle`: not asked since the start. `current`: there is no newer version. `placing`: the new version is being
   * unpacked or installed. `ready`: only the restart is left.
   */
  step: "idle" | "checking" | "current" | "available" | "loading" | "placing" | "ready";
  /** The newest version, if it is newer than this one. */
  release: Release | null;
  /** The part of the download that is there, from 0 to 1. */
  loaded: number;
  /** The user has not put it off. */
  offered: boolean;
  /** Why the last thing the user has asked for did not work. */
  problem: string | null;
  /** The last answer about new versions, 0 if there was none. */
  checkedAt: number;
  /** This is the first start after an update. */
  updated: boolean;
}

function numbersOf(version: string): number[] | undefined {
  const parts = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(version);
  return parts?.slice(1).map(Number);
}

/** Whether `one` is a later version than `two`. Anything but three numbers is no version of ours. */
export function isNewer(one: string, two: string): boolean {
  const [first, second] = [numbersOf(one), numbersOf(two)];
  if (!first || !second) return false;
  const at = first.findIndex((number, index) => number !== second[index]);
  return at >= 0 && first[at] > second[at];
}
