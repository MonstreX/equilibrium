import { DEFAULT_SETTINGS } from "@shared/defaults";
import { setLanguage } from "@shared/texts";
import type { Account, AppState, Limits, Tab } from "@shared/types";
import { beforeEach, expect, it } from "vitest";
import { limitBars, limitsHint, openAccounts } from "../../src/renderer/limit-sign";
import { limitName } from "../../src/renderer/limits";

const NOW = 1_000_000;
const LATER = NOW + 1;
const account = (id: string, provider: string) => ({ id, name: id, provider, env: "win", dir: id }) as Account;
const chat = (id: string, accountId: string, provider: string, projectId = "p") =>
  ({ id, projectId, kind: "chat", provider, accountId, title: id }) as unknown as Tab;
const window = (usedPercent: number, resetsAt: number | null = LATER) => ({ usedPercent, resetsAt });
const limitsOf = (accountId: string, fiveHour?: number, weekly?: number): Limits => ({
  accountId,
  ...(fiveHour === undefined ? {} : { fiveHour: window(fiveHour) }),
  ...(weekly === undefined ? {} : { weekly: window(weekly) }),
  updatedAt: NOW,
});

const app = (limits: Limits[], tabs: Tab[]) =>
  ({
    accounts: [account("a", "claude"), account("b", "codex")],
    projects: [
      { id: "p", env: "win" },
      { id: "q", env: "win" },
    ],
    settings: DEFAULT_SETTINGS,
    limits: Object.fromEntries(limits.map((one) => [one.accountId, one])),
    tabs,
  }) as unknown as AppState;
const both = [chat("1", "a", "claude"), chat("2", "b", "codex"), chat("3", "b", "codex", "q")];

beforeEach(() => setLanguage("en"));

it("takes the accounts of the agents that are open in the project", () => {
  const shell = { id: "4", projectId: "p", kind: "terminal", accountId: "b", shell: {} } as unknown as Tab;
  expect(openAccounts(app([], both), "p")).toEqual(["a", "b"]);
  expect(openAccounts(app([], both), "q")).toEqual(["b"]);
  // A shell without an agent uses up no limits.
  expect(openAccounts(app([], [chat("1", "a", "claude"), shell]), "p")).toEqual(["a"]);
  expect(openAccounts(app([], both))).toEqual(["a", "b"]);
  // Nothing runs in a project that was put aside.
  const state = app([], both);
  const projects = state.projects.map((one) => ({ ...one, inactive: one.id === "p" }));
  expect(openAccounts({ ...state, projects })).toEqual(["b"]);
  expect(openAccounts({ ...state, projects }, "p")).toEqual([]);
});

it("shows nothing below the half, and from there both limits", () => {
  const bars = (...numbers: [number?, number?]) => limitBars(app([limitsOf("a", ...numbers)], both), ["a"], NOW);
  expect(bars(49, 49)).toEqual([]);
  expect(bars(49.9, 49.6)).toEqual([]);
  expect(bars()).toEqual([]);
  expect(bars(50, 3)).toEqual([
    { id: "five-hours", percent: 50, level: "normal" },
    { id: "week", percent: 3, level: "normal" },
  ]);
  expect(bars(undefined, 50)).toEqual([{ id: "week", percent: 50, level: "normal" }]);
  expect([74.9, 75, 89.9, 90, 130].map((used) => bars(used)[0])).toMatchObject([
    { level: "normal" },
    { level: "high" },
    { level: "high" },
    { level: "full" },
    { level: "full", percent: 100 },
  ]);
});

it("shows the fullest limit of several accounts, and none that is already reset", () => {
  const state = app([limitsOf("a", 10, 92), limitsOf("b", 60, 20)], both);
  expect(limitBars(state, ["a", "b"], NOW).map(({ percent }) => percent)).toEqual([60, 92]);
  expect(limitBars(state, ["a", "b"], LATER)).toEqual([]);
  expect(limitsHint(state, ["a", "b"])).toMatch(/Account: a\nFive hours: 10%.*Week: 92%.*Account: b\nFive hours: 60%/s);
});

it("names a limit of another length by its length", () => {
  const name = (minutes?: number) => [limitName("fiveHours", minutes), limitName("week", minutes)];
  expect(name()).toEqual(["Five hours", "Week"]);
  expect(limitName("fiveHours", 300)).toBe("Five hours");
  expect(limitName("week", 10_080)).toBe("Week");
  expect(limitName("fiveHours", 180)).toBe("3 hours");
  expect(limitName("fiveHours", 299)).toBe("5 hours");
  expect(limitName("fiveHours", 90)).toBe("90 minutes");
  expect(limitName("fiveHours", 15)).toBe("15 minutes");
  expect(limitName("week", 43_200)).toBe("30 days");
  setLanguage("ru");
  expect(limitName("week", 43_200)).toBe("30 дней");
});
