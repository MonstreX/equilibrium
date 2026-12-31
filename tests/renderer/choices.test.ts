import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedSession } from "../../src/shared/api";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { AgentCheck } from "../../src/shared/session-choice";
import { setLanguage } from "../../src/shared/texts";
import type { Account, AppState, Limits, Project, Tab } from "../../src/shared/types";

const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ status: "ok" }));
vi.stubGlobal("window", { ade: { invoke, on: () => undefined } });
const { chosenWay, firstChoice, keyOfWorker, signedAccount, signOf, tellCheck, workersIn } = await import(
  "../../src/renderer/choices"
);
const { openNew, openSession } = await import("../../src/renderer/sessions");
const { useView } = await import("../../src/renderer/state");
const { showOpenTab } = await import("../../src/renderer/past");
const { useChats } = await import("../../src/renderer/chat/store");

const account = (id: string, provider: Account["provider"] = "claude", env: Account["env"] = "win"): Account => ({
  ...{ id, provider, env, name: id, dir: id === "main" ? null : id },
});
const [main, work, far, cx] = [
  account("main"),
  account("work"),
  account("far", "claude", "wsl:x"),
  account("cx", "codex"),
];
const project = { id: "p", env: "win", provider: "claude", accounts: {}, path: "C:\\p" } as unknown as Project;
const state = (more: Partial<AppState> = {}) =>
  ({
    ...{ accounts: [main, work, far, cx], projects: [project], tabs: [], pastUses: [], limits: {} },
    ...{ settings: { ...DEFAULT_SETTINGS } },
    ...more,
  }) as unknown as AppState;
const unknown = () => undefined;

beforeEach(() => {
  setLanguage("en");
  invoke.mockClear();
});

it("shows the sign the user has given an account, and otherwise its own", () => {
  const usual = signOf(work, [main, work]);
  expect(signOf({ ...work, letters: "HQ" }, [main, work])).toEqual({ ...usual, letters: "HQ" });
  expect(signOf({ ...work, color: "#123456" }, [main, work])).toEqual({ ...usual, color: "#123456" });
});

it("tells the account of a tab only if the agent has several in its system", () => {
  const tab = (more: object) =>
    ({ id: "t", projectId: "p", kind: "chat", provider: "claude", title: "t", ...more }) as Tab;
  expect(signedAccount(state(), tab({}))).toBe(main);
  expect(signedAccount(state(), tab({ accountId: "work" }))).toBe(work);
  expect(signedAccount(state(), tab({ provider: "codex" }))).toBeUndefined();
  expect(signedAccount(state({ accounts: [main, far] }), tab({}))).toBeUndefined();
  // No agent runs in it.
  expect(signedAccount(state(), tab({ kind: "terminal", shell: "cmd" }))).toBeUndefined();
  expect(signedAccount(state(), tab({ kind: "file", path: "a" }))).toBeUndefined();
});

describe("a new session", () => {
  it("offers every agent with all of its accounts in the system", () => {
    expect(workersIn(state(), project).map(keyOfWorker)).toEqual([
      "claude main",
      "claude work",
      "codex cx",
      "opencode ",
    ]);
    expect(workersIn(state(), { env: "wsl:x" }).map(keyOfWorker)).toEqual(["claude far", "codex ", "opencode "]);
  });

  it("begins with what is usual in the project, later with the last choice", () => {
    expect(firstChoice(state(), project, unknown)).toMatchObject({ worker: { account: main }, view: "chat" });
    const recent: Project["recent"] = [
      { provider: "codex", accountId: "cx", view: "terminal" },
      { provider: "claude", accountId: "work", view: "chat" },
    ];
    const used = { ...project, recent };
    expect(firstChoice(state(), used, unknown)).toMatchObject({ worker: { account: cx }, view: "terminal" });
  });

  it("goes past a choice that cannot work now", () => {
    const used: Project = {
      ...project,
      recent: [
        { provider: "claude", accountId: "gone", view: "chat" },
        { provider: "codex", accountId: "cx", view: "chat" },
        { provider: "claude", accountId: "work", view: "chat" },
      ],
    };
    const checkOf = ({ provider }: { provider: string }): AgentCheck | undefined =>
      provider === "codex" ? { state: "loggedOut" } : undefined;
    expect(firstChoice(state(), used, checkOf).worker?.account).toBe(work);
    // The view belongs to the choice that is taken.
    const other: Project["recent"] = [{ provider: "claude", accountId: "gone", view: "terminal" }];
    expect(firstChoice(state(), { ...project, recent: other }, unknown)).toMatchObject({
      ...{ worker: { account: main }, view: "chat" },
    });
    // There is always one to look at, also if none works.
    expect(firstChoice(state(), used, () => ({ state: "missing" })).worker?.account).toBe(cx);
  });

  it("opens as a chat or in a terminal, and shows its project", async () => {
    useView.setState({ app: state() });
    await openNew(project, { provider: "claude", account: main, view: "chat" });
    await openNew(project, { provider: "codex", account: cx, view: "terminal" });
    expect(invoke.mock.calls).toEqual([
      ["openChat", "p", { provider: "claude", accountId: "main" }],
      ["setActiveProject", "p"],
      ["shareAccount", "p", "cx", {}],
      ["openTerminal", "p", { agent: "codex", accountId: "cx" }],
      ["setActiveProject", "p"],
    ]);
  });
});

describe("a saved conversation", () => {
  const one: SavedSession = {
    ...{ env: "win", provider: "claude", sessionId: "s", title: "Fix the cart", folder: "C:\\p", projectId: "p" },
    ...{ branch: "", isArchived: false, updatedAt: 0 },
  };
  const wayIn = (app: AppState, chosen = {}, from = {}) => chosenWay(app, one, project, from, chosen);

  it("is not open in a tab of another computer that has one with the same id", () => {
    const tab = { id: "t", projectId: "p", kind: "chat", provider: "claude", sessionId: one.sessionId } as Tab;
    expect(wayIn(state({ tabs: [tab] })).tab).toBe(tab);
    expect(wayIn(state({ tabs: [tab], projects: [{ ...project, env: "ssh:a" }] })).tab).toBeUndefined();
  });

  it("goes on as when its tab was closed", () => {
    expect(wayIn(state())).toMatchObject({ worker: { account: main }, view: "chat", isUsual: true });
    const pastUses = [{ sessionId: "s", accountId: "work", view: "terminal" as const }];
    expect(wayIn(state({ pastUses }))).toMatchObject({ worker: { account: work }, view: "terminal", isUsual: true });
    const ofServer = pastUses.map((use) => ({ ...use, server: "a" }));
    expect(wayIn(state({ pastUses: ofServer }))).toMatchObject({ worker: { account: main }, view: "chat" });
    const lost = [{ sessionId: "s", accountId: "gone", view: "chat" as const }];
    expect(wayIn(state({ pastUses: lost })).worker.account).toBe(main);
  });

  it("goes on as the user has chosen", () => {
    const chosen = { worker: { provider: "claude", account: work }, view: "terminal" };
    expect(wayIn(state(), chosen)).toMatchObject({ ...chosen, isUsual: false });
  });

  it("is what it is while it is open in a tab", () => {
    const tab = {
      ...{ id: "t", projectId: "p", kind: "terminal", title: "t", shell: "cmd", accountId: "work" },
      agent: { provider: "claude", sessionId: "s" },
    } as Tab;
    const way = wayIn(state({ tabs: [tab] }));
    expect(way).toMatchObject({ tab, worker: { account: work }, view: "terminal", isUsual: true });
  });

  it("takes the account of the chat that has asked for it", () => {
    const pastUses = [{ sessionId: "s", accountId: "work", view: "terminal" as const }];
    const inChat = wayIn(state({ pastUses }), {}, { from: "c" });
    expect(inChat).toMatchObject({ worker: { account: main }, view: "chat" });
    expect(wayIn(state(), {}, { from: "c", accountId: "work" }).worker.account).toBe(work);
  });

  it("shows the tab it is open in without any other step", async () => {
    const tab = { id: "t", projectId: "other" } as Tab;
    await showOpenTab(tab);
    expect(invoke.mock.calls).toEqual([["setActiveTab", "other", "t"]]);
    // The chat that has asked for it is not needed any more, unless something has been said in it.
    invoke.mockClear();
    const chat = (items: object[]) => ({ items, info: {} });
    useChats.setState({ chats: { empty: chat([]), used: chat([{ id: "1" }]) } } as never);
    await showOpenTab(tab, "used");
    await showOpenTab(tab, "empty");
    expect(invoke.mock.calls.filter(([method]) => method === "closeTab")).toEqual([["closeTab", "empty"]]);
  });

  it("opens directly in a terminal", async () => {
    const tab = { id: "t", projectId: "p", kind: "terminal", shell: "cmd", agent: { provider: "claude" } };
    const app = state();
    useView.setState({ app });
    invoke.mockImplementation(async (method) => (method === "openTerminal" ? tab : { status: "ok" }));
    await openSession(one, {}, { accountId: "main", view: "terminal" });
    expect(invoke.mock.calls.at(-1)).toEqual([
      ...["openTerminal", "p"],
      { agent: "claude", accountId: "main", sessionId: "s", title: "Fix the cart" },
    ]);
  });
});

describe("the state of an agent", () => {
  const now = Date.UTC(2026, 4, 5, 10);
  const limits = (fiveHour: number, resetsAt: number | null): Limits => ({
    accountId: "main",
    fiveHour: { usedPercent: fiveHour, resetsAt },
    updatedAt: now,
  });

  it("is told in a few words", () => {
    expect(tellCheck(undefined, undefined, now)).toEqual({ text: "checking…", isWarning: false });
    expect(tellCheck({ state: "ready" }, undefined, now)).toEqual({ text: "ready", isWarning: false });
    expect(tellCheck({ state: "loggedOut" }, limits(100, null), now).text).toBe("not logged in");
    expect(tellCheck({ state: "asleep" }, undefined, now).isWarning).toBe(false);
  });

  it("warns of a limit that is used up, until it is reset", () => {
    const full = limits(100, now + 60_000);
    expect(tellCheck({ state: "ready" }, full, now)).toMatchObject({
      text: expect.stringMatching(/^limit reached until /),
      isWarning: true,
    });
    expect(tellCheck({ state: "ready" }, full, now + 60_000).text).toBe("ready");
    expect(tellCheck({ state: "ready" }, limits(100, null), now).text).toBe("limit reached");
  });
});

it("gives accounts of one agent different signs", () => {
  const named = (id: string, name: string, provider: Account["provider"] = "claude") => ({
    ...account(id, provider),
    name,
  });
  const all = [named("a", "main"), named("b", "me"), named("c", "work"), named("d", "main", "codex")];
  expect(all.map((one) => signOf(one, all).letters)).toEqual(["MA", "ME", "W", "M"]);
  expect(new Set(all.map((one) => signOf(one, all).color)).size).toBe(4);
});
