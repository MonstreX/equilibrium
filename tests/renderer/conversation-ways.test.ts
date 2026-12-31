import { beforeEach, expect, it, vi } from "vitest";
import type { SavedSession } from "../../src/shared/api";
import { setLanguage } from "../../src/shared/texts";
import type { Account, AppState, Tab } from "../../src/shared/types";

vi.stubGlobal("window", { ade: { invoke: async () => undefined, on: () => undefined } });
const { actionsOf } = await import("../../src/renderer/components/ConversationWays");
const { canHandOver } = await import("../../src/renderer/components/ConversationItems");

const one = { env: "win", provider: "claude", sessionId: "s", title: "talk" } as SavedSession;
const worker = { provider: "claude", account: { id: "main", name: "Main", provider: "claude" } as Account } as const;
const tab = { id: "t", kind: "chat", title: "the tab" } as Tab;
const told = (...given: Parameters<typeof actionsOf>) =>
  actionsOf(...given).map(({ text, view, isUsual }) => [text, view, isUsual]);

beforeEach(() => setLanguage("en"));

it("offers both views, and marks the one it had last", () => {
  const way = { worker, view: "terminal", isUsual: true } as const;
  expect(told(one, way, false)).toEqual([
    ["Chat", "chat", false],
    ["Terminal", "terminal", true],
  ]);
  expect(actionsOf(one, way, false)[0].hint).toBe("Go on in a chat · Claude, Main");
});

it("offers no terminal for an agent that cannot go on there", () => {
  const own = { ...one, provider: "own-agent" as SavedSession["provider"] };
  const way = { worker: { provider: own.provider }, view: "chat", isUsual: true } as const;
  expect(told(own, way, false)).toEqual([["Chat", "chat", true]]);
});

it("only leads to the tab of an open one, unless another account was chosen for it", () => {
  const way = { tab, worker, view: "chat", isUsual: true } as const;
  expect(told(one, way, false)).toEqual([["Show the tab", undefined, true]]);
  expect(told(one, { ...way, isUsual: false }, false)).toEqual([["Go on", undefined, true]]);
});

it("has one action for a chat that takes it over, and for another agent", () => {
  const way = { worker, view: "chat", isUsual: true } as const;
  expect(told(one, way, true)).toEqual([["Go on", undefined, true]]);
  expect(told(one, { ...way, worker: { provider: "codex" }, isUsual: false }, false)).toEqual([
    ["Hand over…", undefined, true],
  ]);
});

it("can hand work over only to an active project on the same computer", () => {
  const state = (...projects: { env: string; inactive?: boolean }[]) => ({ projects }) as unknown as AppState;
  expect(canHandOver(state({ env: "win" }), "wsl:Ubuntu")).toBe(true);
  expect(canHandOver(state({ env: "win", inactive: true }, { env: "ssh:a" }), "win")).toBe(false);
  expect(canHandOver(state({ env: "win" }, { env: "ssh:a" }), "ssh:a")).toBe(true);
  expect(canHandOver(state({ env: "win" }, { env: "ssh:a" }), "ssh:b")).toBe(false);
});
