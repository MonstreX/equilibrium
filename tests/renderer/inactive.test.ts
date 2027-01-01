import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => {
  const mock = vi.fn(async (..._args: unknown[]) => undefined);
  vi.stubGlobal("window", { ade: { invoke: mock }, setTimeout, clearTimeout });
  return mock;
});

import { detailsOf, fitting, putAside } from "../../src/renderer/inactive";
import { useMachines } from "../../src/renderer/machines";
import { useView } from "../../src/renderer/state";
import { restingTabs } from "../../src/shared/inactive";
import { setLanguage } from "../../src/shared/texts";
import type { AppState, Project, Tab } from "../../src/shared/types";

const project = { id: "p", name: "Shop", path: "E:\\shop", env: "win" } as Project;
const tabs = [
  { id: "chat", projectId: "p", kind: "chat", title: "Prices" },
  { id: "shell", projectId: "p", kind: "terminal", title: "Server", panes: { first: "shell", second: "pane" } },
  { id: "pane", projectId: "p", kind: "terminal", title: "Pane", paneOf: "shell" },
  { id: "far", projectId: "q", kind: "terminal", title: "Other" },
] as unknown as Tab[];

beforeEach(() => {
  setLanguage("en");
  invoke.mockClear();
  useView.setState({ app: { projects: [project], tabs } as unknown as AppState, tabStates: {}, question: null });
});

it("asks before it stops what works in the project, and only then", async () => {
  useView.setState({ tabStates: { shell: "idle", far: "working" } });
  await putAside(project);
  expect(invoke.mock.calls).toEqual([["setProjectInactive", "p", true]]);
  invoke.mockClear();

  useView.setState({ tabStates: { chat: "background", shell: "working" } });
  const refused = putAside(project);
  expect(useView.getState().question).toMatchObject({ text: expect.stringContaining("Prices, Server") });
  useView.getState().question?.answer(false);
  await refused;
  expect(invoke).not.toHaveBeenCalled();

  const agreed = putAside(project);
  useView.getState().question?.answer(true);
  await agreed;
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("always asks if the server of the project is not connected, as nobody knows what works there", async () => {
  const away: Project = { ...project, env: "ssh:a" };
  useMachines.setState({ states: [{ id: "a", stage: "waiting" }] });
  const agreed = putAside(away);
  expect(useView.getState().question).toMatchObject({ text: expect.stringContaining("is not connected") });
  useView.getState().question?.answer(true);
  await agreed;
  useMachines.setState({ states: [{ id: "a", stage: "online" }] });
  await putAside(away);
  expect(invoke.mock.calls).toEqual(Array(2).fill(["setProjectInactive", "p", true]));
});

it("tells what is in a tab without opening it", () => {
  const of = (tab: object) => detailsOf({ projectId: "p", ...tab } as Tab, { tabs, project });
  expect(of({ kind: "chat", last: "It costs 5.", draft: "And with tax?" })).toEqual([
    "It costs 5.",
    "Draft: And with tax?",
  ]);
  expect(of({ kind: "chat" })).toEqual([]);
  expect(of(tabs[1])).toEqual(["E:\\shop", "Panes: 2"]);
  expect(of({ id: "x", kind: "terminal", cwd: "E:\\shop\\src" })).toEqual(["E:\\shop\\src"]);
  expect(of({ kind: "browser", url: "" })).toEqual([]);
  expect(of({ kind: "browser", url: "http://localhost/" })).toEqual(["http://localhost/"]);
  expect(of({ kind: "file", path: "src/a.ts" })).toEqual(["src/a.ts"]);
  expect(of({ kind: "diff", commit: "0123456789" })).toEqual(["01234567"]);
  expect(of({ kind: "diff", commit: null, file: "a.ts" })).toEqual(["a.ts"]);
});

it("knows the tabs where nothing runs", () => {
  expect(restingTabs({ projects: [project], tabs }).size).toBe(0);
  expect([...restingTabs({ projects: [{ ...project, inactive: true }], tabs })]).toEqual(["chat", "shell", "pane"]);
});

it("tells how many tabs the preview has no room for", () => {
  const many = (count: number) => fitting(Array.from({ length: count }, () => tabs[0]));
  expect([3, 4, 6].map((count) => many(count).isDense)).toEqual([false, true, true]);
  expect([0, 6, 9].map((count) => [many(count).shown.length, many(count).left])).toEqual([
    [0, 0],
    [6, 0],
    [6, 3],
  ]);
});
