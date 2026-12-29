import { beforeEach, expect, it } from "vitest";
import { alertOf, OneSound } from "../src/main/alerts";
import { DEFAULT_SETTINGS } from "../src/shared/defaults";
import { setLanguage } from "../src/shared/texts";
import type { AppState, Settings, TabState } from "../src/shared/types";

const app = (settings: Partial<Settings>) =>
  ({
    projects: [{ id: "p", name: "Shop" }],
    tabs: [
      { id: "chat", projectId: "p", kind: "chat", provider: "claude", title: "Prices" },
      { id: "shell", projectId: "p", kind: "terminal", title: "bash" },
    ],
    settings: { ...DEFAULT_SETTINGS, ...settings },
  }) as unknown as AppState;

const ALL: TabState[] = ["idle", "working", "attention", "exited", "error", "background"];
/** What is said about each of the states. */
const said = (settings: Partial<Settings>, acted = true, tabId = "chat") =>
  ALL.map((state) => alertOf(app(settings), { tabId, state, acted })?.text);

beforeEach(() => setLanguage("en"));

it("says nothing without the settings, without an agent that has acted, and about unknown tabs", () => {
  const nothing = ALL.map(() => undefined);
  expect(said({})).toEqual(nothing);
  expect(said({ notifyAttention: true, notifyDone: true }, false)).toEqual(nothing);
  expect(said({ notifyAttention: true, notifyDone: true }, true, "none")).toEqual(nothing);
});

it("says that an agent waits, and names the tab and the project", () => {
  const waits = "The agent waits for your answer.";
  expect(said({ notifyAttention: true })).toEqual([undefined, undefined, waits, undefined, undefined, undefined]);
  expect(alertOf(app({ notifyAttention: true }), { tabId: "chat", state: "attention", acted: true })).toMatchObject({
    ...{ tab: { id: "chat", projectId: "p" }, title: "Prices · Shop", text: waits },
  });
});

it("leaves the sound to Windows only if the user has chosen that one", () => {
  const silent = (state: TabState, settings: Partial<Settings>) => {
    const all = app({ notifyAttention: true, notifyDone: true, ...settings });
    return alertOf(all, { tabId: "chat", state, acted: true })?.silent;
  };
  expect([silent("attention", {}), silent("idle", {})]).toEqual([true, true]);
  const asks = { soundAsk: "windows", soundDone: "none" } as const;
  // A failure has the sound of a question.
  expect(["attention", "error", "idle"].map((state) => silent(state as TabState, asks))).toEqual([false, false, true]);
  expect([silent("attention", { soundDone: "windows" }), silent("idle", { soundDone: "windows" })]).toEqual([
    true,
    false,
  ]);
});

it("makes one sound of what comes within a moment", () => {
  const one = new OneSound();
  // Something silent takes the place of nothing.
  expect([one.isTaken("a", "done", undefined, 0), one.isTaken("a", "done", "none", 0)]).toEqual([false, false]);
  expect([0, 999, 1000].map((now) => one.isTaken("a", "done", "windows", now))).toEqual([false, true, false]);
  expect([1100, 1999].map((now) => one.isTaken("a", "asks", "windows", now))).toEqual([true, true]);
  // The window has not played the sound for the end yet and gives it up for the question.
  expect(one.isTaken("a", "done", "harp", 3000)).toBe(false);
  expect([3299, 3310, 4298].map((now) => one.isTaken("a", "asks", "windows", now))).toEqual([false, true, true]);
  // This one was played.
  expect(one.isTaken("a", "done", "harp", 5000)).toBe(false);
  expect(one.isTaken("a", "failed", "windows", 5300)).toBe(true);
  // The window drops the sound of an end if the agent goes on at once, or if a failure follows that makes none.
  expect(one.isTaken("a", "done", "harp", 7000)).toBe(false);
  one.drops("b", 7100);
  one.drops("a", 7200);
  expect(one.isTaken("b", "asks", "windows", 7500)).toBe(false);
  expect(one.isTaken("a", "done", "harp", 9000)).toBe(false);
  expect(one.isTaken("b", "failed", undefined, 9100)).toBe(false);
  expect(one.isTaken("c", "asks", "windows", 9500)).toBe(false);
  // This one was heard before the agent went on.
  expect(one.isTaken("a", "done", "harp", 11_000)).toBe(false);
  one.drops("a", 11_400);
  expect(one.isTaken("b", "asks", "windows", 11_500)).toBe(true);
  // Two have ended together, and only one of them goes on.
  expect(one.isTaken("a", "done", "harp", 13_000)).toBe(false);
  expect(one.isTaken("b", "done", "harp", 13_100)).toBe(true);
  one.drops("a", 13_200);
  expect(one.isTaken("c", "asks", "windows", 13_600)).toBe(true);
  // The window does not begin to gather anew after a tab has gone on: the second end is heard at 15 300.
  expect(one.isTaken("a", "done", "harp", 15_000)).toBe(false);
  one.drops("a", 15_100);
  expect(one.isTaken("b", "done", "harp", 15_200)).toBe(false);
  expect(one.isTaken("c", "asks", "windows", 15_400)).toBe(true);
  // A question without a sound silences the ends beside it, so the failure is the first to be heard.
  expect(one.isTaken("a", "done", "harp", 17_000)).toBe(false);
  expect(one.isTaken("c", "asks", undefined, 17_100)).toBe(false);
  expect(one.isTaken("b", "done", "harp", 17_200)).toBe(false);
  expect(one.isTaken("d", "failed", "windows", 17_600)).toBe(false);
  // An own sound that is still to come counts as well.
  expect(one.isTaken("a", "asks", "glass", 19_000)).toBe(false);
  expect(one.isTaken("b", "done", "windows", 19_100)).toBe(true);
  // The tab is closed, or its project put aside, before the window has told of it.
  const closed = { projects: [], tabs: [] };
  const aside = { projects: [{ id: "p", inactive: true }], tabs: [{ id: "a", projectId: "p" }] };
  for (const [index, state] of [closed, aside].entries()) {
    const now = 21_000 + index * 3000;
    expect(one.isTaken("a", "done", "harp", now)).toBe(false);
    one.follow(state as unknown as AppState, now + 100);
    expect(one.isTaken("c", "asks", "windows", now + 600)).toBe(false);
  }
});

it("says that an agent has finished or failed", () => {
  const [done, failed] = ["The agent has finished.", "The agent has stopped with an error."];
  expect(said({ notifyDone: true })).toEqual([done, undefined, undefined, done, failed, done]);
});
