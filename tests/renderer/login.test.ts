import { beforeEach, expect, it, vi } from "vitest";
import type { LoginResult } from "../../src/shared/session-choice";
import type { Account, AppState, Project, Tab } from "../../src/shared/types";

const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined);
vi.stubGlobal("window", { ade: { invoke, on: () => undefined } });
const { goOnAfterLogin } = await import("../../src/renderer/login");
const { useView } = await import("../../src/renderer/state");

const main: Account = { id: "main", provider: "claude", env: "win", name: "main", dir: null };
const work: Account = { ...main, id: "work", dir: "w" };
const project = { id: "p", env: "win", provider: "claude", accounts: {} } as unknown as Project;
const next = { provider: "claude", accountId: "main", view: "chat" } as const;
const tab = (id: string, more: object = {}) =>
  ({ id, projectId: "p", kind: "terminal", title: id, shell: "cmd", ...more }) as Tab;

function show(active: string, more: object = {}): void {
  const tabs = [tab("one"), tab("login", { login: true, next, ...more }), tab("two")];
  const app = { accounts: [main, work], projects: [project], tabs, activeProjectId: "p", activeTabs: { p: active } };
  useView.setState({ app: app as unknown as AppState });
}

/** What the agent says each time it is asked. */
function answers(...results: LoginResult[]): void {
  invoke.mockImplementation(async (method) => {
    if (method === "checkLogin") return results.length > 1 ? results.shift() : results[0];
    if (method === "openChat") return { id: "new" };
    return { status: "ok" };
  });
}
const called = () => invoke.mock.calls.map(([method]) => method);

beforeEach(() => vi.clearAllMocks());

it("opens the session in the place of the tab with the login", async () => {
  show("login");
  answers({ state: "ready", accountId: "main" });
  expect(await goOnAfterLogin("login")).toMatchObject({ state: "ready" });
  expect(invoke.mock.calls).toEqual([
    ["checkLogin", "login"],
    ["openChat", "p", { provider: "claude", accountId: "main" }],
    ["setActiveProject", "p"],
    ["reorderTabs", "p", ["one", "new", "login", "two"]],
    ["closeTab", "login"],
  ]);
});

it("opens nothing as long as the login is missing, or while the user is in another tab", async () => {
  show("login");
  answers({ state: "loggedOut" });
  expect(await goOnAfterLogin("login")).toEqual({ state: "loggedOut" });
  show("two");
  answers({ state: "ready", accountId: "main" });
  await goOnAfterLogin("login");
  show("login", { next: undefined });
  await goOnAfterLogin("login");
  expect(called()).toEqual(["checkLogin", "checkLogin", "checkLogin"]);
});

it("asks once more if the login has ended while the agent was being asked, and opens one session only", async () => {
  show("login");
  answers({ state: "loggedOut" }, { state: "ready", accountId: "main" });
  const first = goOnAfterLogin("login");
  expect(await goOnAfterLogin("login")).toMatchObject({ state: "ready" });
  expect(await first).toMatchObject({ state: "ready" });
  expect(called().filter((method) => method === "openChat")).toHaveLength(1);
});

it("opens nothing if the user cancels while the conversations are being connected", async () => {
  show("login");
  invoke.mockImplementation(async (method) => {
    if (method === "checkLogin") return { state: "ready", accountId: "work" };
    show("login", { next: undefined });
    return { status: "ok" };
  });
  await goOnAfterLogin("login");
  expect(called()).toEqual(["checkLogin", "shareAccount"]);
});

it("says nothing about a check that the user has cancelled, but about any other that fails", async () => {
  show("login");
  invoke.mockRejectedValue(new Error("no such tab"));
  await expect(goOnAfterLogin("login")).rejects.toThrow("no such tab");
  invoke.mockImplementation(async () => {
    show("login", { next: undefined });
    throw new Error("no such tab");
  });
  expect(await goOnAfterLogin("login")).toBeUndefined();
});

it("closes no tab in which the user works beside the login", async () => {
  show("login", { panes: {} });
  answers({ state: "ready", accountId: "main" });
  await goOnAfterLogin("login");
  expect(called()).toContain("forgetNext");
  expect(called()).not.toContain("closeTab");
});

it("forgets the session if the user refuses what it needs", async () => {
  show("login");
  invoke.mockImplementation(async (method) => {
    if (method === "checkLogin") return { state: "ready", accountId: "work" };
    return method === "shareAccount" ? { status: "merge", files: 1, links: [], backupDir: "b" } : undefined;
  });
  const done = goOnAfterLogin("login");
  await vi.waitFor(() => expect(useView.getState().question).not.toBeNull());
  useView.getState().question?.answer(false);
  await done;
  expect(called()).toEqual(["checkLogin", "shareAccount", "forgetNext"]);
});
