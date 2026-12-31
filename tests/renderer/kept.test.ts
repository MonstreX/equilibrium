import { beforeEach, expect, it, vi } from "vitest";
import type { AppState } from "../../src/shared/types";

const kept = new Map<string, string>();
vi.stubGlobal("window", {
  localStorage: {
    get length() {
      return kept.size;
    },
    key: (index: number) => [...kept.keys()][index] ?? null,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, text: string) => kept.set(key, text),
    removeItem: (key: string) => kept.delete(key),
  },
});

import { dropForgotten, keepHere, keptHere } from "../../src/renderer/kept";

const state = (machines: string[], tabs: string[], more: Partial<AppState> = {}) =>
  ({
    projects: [{ id: "p", env: "ssh:a" }],
    tabs: tabs.map((id) => ({ id, kind: "chat", projectId: "p" })),
    settings: { machines: machines.map((id) => ({ id })) },
    ...more,
  }) as unknown as AppState;

beforeEach(() => {
  kept.clear();
  kept.set("of somebody else", "stays");
  keepHere("unsent:chat:one", "a", { text: "typed" });
  keepHere("unsent:file:two", "a", null);
  keepHere("doubt:one", "a", { text: "sent" });
  keepHere("unsent:chat:three", "b", "x");
});

it("keeps what belongs to a tab that is there, or may still be there", () => {
  dropForgotten(state(["a", "b"], ["one", "two", "three"]));
  expect(kept.size).toBe(5);
  dropForgotten(state(["a", "b"], [], { away: ["a"], parted: ["b"] }));
  expect(kept.size).toBe(5);
  expect(keptHere("unsent:chat:one")).toEqual({ text: "typed" });
  expect(keptHere("unsent:file:two")).toBeNull();
  expect(keptHere("unsent:chat:two")).toBeUndefined();
});

it("forgets what was typed into a tab that has been closed meanwhile", () => {
  dropForgotten(state(["a", "b"], ["two"], { away: ["b"] }));
  expect([...kept.keys()]).toEqual(["of somebody else", "unsent:file:two", "unsent:chat:three"]);
});

it("forgets everything of a server that was removed, also one that is out of reach", () => {
  dropForgotten(state(["b"], [], { away: ["a", "b"] }));
  expect([...kept.keys()]).toEqual(["of somebody else", "unsent:chat:three"]);
});
