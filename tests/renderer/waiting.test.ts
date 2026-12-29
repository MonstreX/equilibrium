import { expect, it } from "vitest";
import { onlyOpen } from "../../src/renderer/chat/forget";
import { projectSign } from "../../src/renderer/project-sign";
import type { AppState, TabState } from "../../src/shared/types";

const chat = (id: string, projectId: string) => ({ id, projectId, kind: "chat", provider: "claude" });

it("marks a project with the most urgent of what its agents do", () => {
  const shell = { id: "shell", projectId: "p", kind: "terminal" };
  const tabs = [chat("a", "p"), chat("b", "p"), chat("c", "other"), shell, { ...shell, projectId: "shells" }];
  const app = { tabs, activeProjectId: "p", activeTabs: { p: "a", other: "c" } } as unknown as AppState;
  const sign = (projectId: string, tabStates: Record<string, TabState>, finished: string[] = []) => {
    const found = projectSign({ app, tabStates }, finished, projectId);
    return found && `${found.state} ${found.count}`;
  };
  expect(sign("p", { a: "attention", b: "working" })).toBe("attention 1");
  expect(sign("p", { a: "working", b: "working", c: "attention" })).toBe("working 2");
  expect(sign("p", { a: "working" }, ["b"])).toBe("working 1");
  expect(sign("p", { a: "background", b: "background" }, ["b"])).toBe("finished 1");
  expect(sign("p", { a: "background", b: "idle" })).toBe("background 1");
  expect(sign("p", { a: "idle", b: "exited" })).toBe("paused 0");
  expect(sign("other", {})).toBe("paused 0");
  // A command in a shell is no work of an agent, and without agents nothing rests.
  expect(sign("p", { shell: "working" })).toBe("paused 0");
  expect(sign("shells", { shell: "working" })).toBeUndefined();
});

it("forgets what belongs to closed tabs", () => {
  const kept = { a: 1, b: 2 };
  expect(onlyOpen(kept, new Set(["a", "b", "c"]))).toBe(kept);
  expect(onlyOpen(kept, new Set(["b"]))).toEqual({ b: 2 });
});
