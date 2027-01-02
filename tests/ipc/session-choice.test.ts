import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moduleOf } from "../../src/main/agents";
import type { AccountDesk } from "../../src/main/ipc/accounts";
import { agentVersion, checkAgent } from "../../src/main/ipc/agent-checks";
import { dispatch, type Handlers } from "../../src/main/ipc/dispatch";
import { createHandlers, type Parts } from "../../src/main/ipc/handlers";
import { rememberChoice, rememberPast, rememberRecent } from "../../src/main/ipc/uses";
import { Store } from "../../src/main/store";
import { type PastUse, type Recent, type SessionChoice, withPast, withRecent } from "../../src/shared/session-choice";
import type { Account, Project, Tab } from "../../src/shared/types";

// The systems of the person at the computer have nothing to do with it.
vi.mock("../../src/main/env/run", async (original) => ({
  ...(await original<typeof import("../../src/main/env/run")>()),
  runningDistros: async () => ["Awake"],
}));

let root: string;
let store: Store;
const account = (id: string, more: Partial<Account> = {}): Account => ({
  ...{ id, name: id, dir: id === "main" ? null : `C:\\${id}`, env: "win", provider: "claude" },
  ...more,
});
const project = (): Project => store.project("p");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#5b8def", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  store.state.accounts.push(
    ...[
      account("main"),
      account("work"),
      account("far", { env: "wsl:Awake" }),
      account("cx", { provider: "codex", dir: null }),
    ],
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  store.flush();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const chat = (more: object = {}) =>
  ({ id: "c", projectId: "p", kind: "chat", title: "c", provider: "claude", ...more }) as Tab;
const terminal = (more: object = {}) =>
  ({ id: "t", projectId: "p", kind: "terminal", title: "t", shell: "cmd", ...more }) as Tab;

it("asks for a version only where the agent is and a system runs", async () => {
  const { claude } = { claude: moduleOf("claude") };
  const isInstalled = vi.spyOn(claude, "isInstalled").mockResolvedValue(true);
  const version = vi.spyOn(claude, "version").mockResolvedValue("1.2.3");
  expect(await agentVersion("win", "claude")).toBe("1.2.3");
  expect(await agentVersion("wsl:Asleep", "claude")).toBeNull();
  version.mockResolvedValue(undefined);
  expect(await agentVersion("wsl:Awake", "claude")).toBeNull();
  isInstalled.mockResolvedValue(false);
  version.mockClear();
  expect(await agentVersion("win", "claude")).toBeNull();
  expect(version).not.toHaveBeenCalled();
});

describe("the last choices", () => {
  const choice = (provider: SessionChoice["provider"], view: SessionChoice["view"]): SessionChoice => ({
    provider,
    view,
  });

  it("are different ones, the newest first", () => {
    const all = [
      choice("claude", "chat"),
      choice("codex", "chat"),
      choice("claude", "terminal"),
      choice("claude", "chat"),
      choice("opencode", "chat"),
    ].reduce(withRecent, [] as Recent[]);
    expect(all).toEqual([
      choice("opencode", "chat"),
      choice("claude", "chat"),
      choice("claude", "terminal"),
      choice("codex", "chat"),
    ]);
  });

  it("may be shells and commands as well, and do not grow without end", () => {
    const all: Recent[] = [{ shell: "cmd" }, { commandId: "cmd" }, choice("claude", "chat"), { shell: "cmd" }];
    for (const one of all) rememberRecent(store, "p", one);
    expect(project().recent).toEqual([{ shell: "cmd" }, choice("claude", "chat"), { commandId: "cmd" }]);
    for (let number = 0; number < 30; number++) rememberRecent(store, "p", { commandId: `${number}` });
    // The window begins with the last session, however many commands came after it.
    expect(project().recent).toHaveLength(11);
    expect(project().recent?.at(-1)).toEqual(choice("claude", "chat"));
  });

  it("are kept in the project with the account the tab has", () => {
    rememberChoice(store, chat());
    rememberChoice(store, terminal({ agent: { provider: "claude", sessionId: "s" }, accountId: "work" }));
    // An ordinary terminal is no session. An agent may work without an account, as with a key of the API.
    rememberChoice(store, terminal());
    store.state.accounts = store.state.accounts.filter(({ provider }) => provider !== "codex");
    rememberChoice(store, terminal({ agent: { provider: "codex" } }));
    expect(project().recent).toEqual([
      { provider: "codex", view: "terminal" },
      { provider: "claude", accountId: "work", view: "terminal" },
      { provider: "claude", accountId: "main", view: "chat" },
    ]);
  });
});

describe("a conversation whose tab is closed", () => {
  it("is remembered with its account and its view, the last time only", () => {
    rememberPast(store, [chat({ sessionId: "one" }), chat(), terminal()]);
    rememberPast(store, [
      terminal({ agent: { provider: "claude", sessionId: "one" }, accountId: "work" }),
      // The user has started another agent in the tab.
      terminal({ running: { provider: "codex", sessionId: "two", cwd: root } }),
      // Without a name it is the first agent the app has known.
      terminal({ running: { sessionId: "three", cwd: root }, accountId: "work" }),
    ]);
    expect(store.state.pastUses).toEqual([
      { sessionId: "one", accountId: "work", view: "terminal" },
      { sessionId: "two", accountId: "cx", view: "terminal" },
      { sessionId: "three", accountId: "work", view: "terminal" },
    ]);
  });

  it("keeps its own account if another agent was only chosen after it", () => {
    const before = [{ provider: "claude" as const, sessionId: "one", accountId: "work" }];
    rememberPast(store, [chat({ provider: "codex", accountId: "cx", sessionId: "new", before, due: "unused" })]);
    expect(store.state.pastUses).toEqual([{ sessionId: "one", accountId: "work", view: "chat" }]);
    expect(store.state.chains).toEqual([]);
  });

  it("does not make the state grow without end", () => {
    const uses = Array.from({ length: 400 }, (_, index): PastUse => ({ sessionId: `${index}`, view: "chat" }));
    const kept = withPast(uses.slice(100), uses.slice(0, 100));
    expect(kept).toHaveLength(300);
    expect(kept[0].sessionId).toBe("0");
  });
});

it("opens the state of an earlier version, and keeps the new one", () => {
  rememberChoice(store, chat());
  rememberPast(store, [chat({ sessionId: "one" })]);
  store.flush();
  const file = join(root, "state.json");
  const again = () => new Store(root, () => undefined).state;
  expect(again()).toMatchObject({ pastUses: [{ sessionId: "one" }], projects: [{ recent: [{ view: "chat" }] }] });
  const { pastUses, projects, ...old } = JSON.parse(readFileSync(file, "utf8"));
  const before = projects.map(({ recent, ...rest }: Project) => rest);
  writeFileSync(file, JSON.stringify({ ...old, projects: before }));
  expect(again()).toMatchObject({ pastUses: [], projects: [{ id: "p" }] });
});

describe("checkAgent", () => {
  const claude = moduleOf("claude");
  const isInstalled = () => vi.spyOn(claude, "isInstalled").mockResolvedValue(true);
  const says = (status: object) => {
    if (!claude.accounts) throw new Error("no accounts");
    return vi.spyOn(claude.accounts, "status").mockResolvedValue({ accountId: "main", loggedIn: false, ...status });
  };

  it("tells whether the agent is logged in", async () => {
    isInstalled();
    const status = says({ loggedIn: true });
    expect(await checkAgent(store, "win", "claude", "main")).toEqual({ state: "ready" });
    status.mockResolvedValue({ accountId: "main", loggedIn: false });
    expect(await checkAgent(store, "win", "claude", "main")).toEqual({ state: "loggedOut" });
    status.mockResolvedValue({ accountId: "main", loggedIn: false, error: "no net" });
    expect(await checkAgent(store, "win", "claude", "main")).toEqual({ state: "failed", reason: "no net" });
  });

  it("does not ask an agent that is not there", async () => {
    isInstalled().mockResolvedValue(false);
    const status = says({ loggedIn: true });
    expect(await checkAgent(store, "win", "claude", "main")).toEqual({ state: "missing" });
    expect(status).not.toHaveBeenCalled();
  });

  it("starts no system only to look", async () => {
    const looked = isInstalled();
    const status = says({ loggedIn: true });
    expect(await checkAgent(store, "wsl:Asleep", "claude")).toEqual({ state: "asleep" });
    expect(looked).not.toHaveBeenCalled();
    expect(await checkAgent(store, "wsl:Awake", "claude", "far")).toEqual({ state: "ready" });
    expect(status).toHaveBeenCalledOnce();
  });

  it("wants a login where there is no account yet, but not of an agent without accounts", async () => {
    isInstalled();
    const status = says({ loggedIn: false });
    expect(await checkAgent(store, "win", "claude")).toEqual({ state: "loggedOut" });
    // A key of the API is enough for the agent, and makes no account.
    status.mockResolvedValue({ accountId: "", loggedIn: true });
    expect(await checkAgent(store, "win", "claude")).toEqual({ state: "ready" });
    expect(status.mock.lastCall?.[0]).toMatchObject({ provider: "claude", env: "win", dir: null });
    vi.spyOn(moduleOf("opencode"), "isInstalled").mockResolvedValue(true);
    expect(await checkAgent(store, "win", "opencode")).toEqual({ state: "ready" });
  });

  it("refuses an account of another agent or system", async () => {
    await expect(checkAgent(store, "win", "claude", "cx")).rejects.toThrow("another agent");
    await expect(checkAgent(store, "win", "claude", "far")).rejects.toThrow("another environment");
  });
});

describe("openTerminal with a conversation", () => {
  const openAgent = vi.fn((_project: Project, _provider: string, _account?: string, _past?: object) =>
    terminal({ agent: { provider: "claude", sessionId: "new" } }),
  );
  const handlers = () =>
    createHandlers({
      store,
      accounts: { handlers: () => ({}), openAgent } as unknown as AccountDesk,
      ...{
        files: { handlers: () => ({}) },
        git: { handlers: () => ({}) },
        describing: { handlers: () => ({}) },
        edits: { handlers: () => ({}) },
        browser: { handlers: () => ({}) },
      },
      ...{ switches: { handlers: () => ({}) }, pages: { handlers: () => ({}) } },
    } as unknown as Parts);
  beforeEach(() => openAgent.mockClear());

  it("gives it to the agent, and is no new choice", async () => {
    await handlers().openTerminal("p", { agent: "claude", sessionId: "s", title: "Shop" });
    expect(openAgent.mock.lastCall?.slice(1)).toEqual(["claude", undefined, { sessionId: "s", title: "Shop" }]);
    expect(project().recent).toBeUndefined();
    await handlers().openTerminal("p", { agent: "claude" });
    expect(project().recent).toEqual([{ provider: "claude", accountId: "main", view: "terminal" }]);
  });

  it("shows the tab in which it is open already", async () => {
    store.state.tabs.push(chat({ sessionId: "s" }), chat({ id: "other" }));
    store.state.activeTabs.p = "other";
    expect(await handlers().openTerminal("p", { agent: "claude", sessionId: "s" })).toMatchObject({ id: "c" });
    expect(openAgent).not.toHaveBeenCalled();
    expect(store.state.activeTabs.p).toBe("c");
  });

  it("takes only a number the agent can have, and only with an agent", async () => {
    const open = vi.fn();
    const own = { openTerminal: open } as unknown as Handlers;
    const number = "22222222-2222-4222-8222-222222222222";
    const ok = async (options: object) => (await dispatch(own, "openTerminal", ["p", options])).ok;
    expect(await ok({ agent: "claude", sessionId: number, title: "Shop" })).toBe(true);
    expect(await ok({ agent: "claude", sessionId: "x; calc" })).toBe(false);
    expect(await ok({ shell: "cmd", sessionId: number })).toBe(false);
    expect(open).toHaveBeenCalledOnce();
  });
});
