import { beforeEach, describe, expect, it } from "vitest";
import type { Reply } from "../../src/main/ipc/dispatch";
import { MachineProjects } from "../../src/main/machines/projects";
import type { Events } from "../../src/shared/api";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { Account, AppState, ChatInfo, ChatItem, ChatTab, Project, TerminalTab } from "../../src/shared/types";

/** Agents, their accounts and their chats on the server `a`, beside those of this computer. */

const project = (id: string, env: Project["env"], accounts = {}): Project => ({
  ...{ id, name: id, path: "/p", env, color: "#112233", provider: "claude", accounts },
  ...{ commands: [], allowedSites: [] },
});
const account = (id: string, env: Account["env"], dir: string | null = null): Account => ({
  ...{ id, env, dir, provider: "claude", name: "Main" },
});
const chat = (id: string, more: Partial<ChatTab> = {}): ChatTab => ({
  ...{ id, projectId: "p", kind: "chat", title: id, provider: "claude" },
  ...more,
});
const login = (id: string, more: Partial<TerminalTab> = {}): TerminalTab => ({
  ...{ id, projectId: "", kind: "terminal", title: "Login", shell: "linux", login: true },
  ...more,
});
const info: ChatInfo = { tabId: "c", status: "idle", models: [], permissionMode: "", modes: [], commands: [] };

const own: AppState = {
  ...{ open: true, searched: [], skippedSystems: [], newPlaces: {}, pastUses: [], chains: [], groups: [] },
  ...{ activeProjectId: "o", activeTabs: {}, window: { width: 1, height: 1, maximized: false } },
  settings: {
    ...DEFAULT_SETTINGS,
    machines: ["a", "b"].map((id) => ({ id, name: id.toUpperCase(), address: id, login: "auto" })),
  },
  projects: [project("o", "win"), project("p", "ssh:a", { claude: "m2" })],
  accounts: [account("m1", "win")],
  limits: { m1: { accountId: "m1", updatedAt: 1 } },
  agentChoices: { claude: { models: [], modes: ["here"] } },
  tabs: [],
};
const there = (more: Partial<AppState> = {}) => ({
  ...{ projects: [project("p", "linux", { claude: "m2" })], activeTabs: { p: "c" } },
  tabs: [chat("c")],
  accounts: [account("m2", "linux"), account("m3", "linux", "/home/me/.claude-b")],
  ...more,
});

const calls: [string, string, ...unknown[]][] = [];
const events: [string, unknown][] = [];
let answer: (method: string, where: string) => unknown;
let shown: AppState;
let machines: MachineProjects;
const told = (kind: keyof Events) => events.filter(([event]) => event === kind).map(([, payload]) => payload);
const said = (reply: Reply) => (reply.ok ? reply.value : reply.error);
const call = async (method: string, ...args: unknown[]) => said(await machines.call(method, args));
const replyFrom = (where: string, method: string, args: unknown[]): Promise<Reply> => {
  calls.push([where, method, ...args]);
  const value = answer(method, where);
  return Promise.resolve(value instanceof Error ? { ok: false, error: value.message } : { ok: true, value });
};

beforeEach(() => {
  answer = () => ({});
  const show = () => {
    shown = machines.follow(structuredClone(own));
  };
  machines = new MachineProjects({
    own: (method, args) => replyFrom("own", method, args),
    there: replyFrom,
    tell: () => undefined,
    changed: show,
    receive: (event, payload) => events.push([event, payload]),
  });
  show();
  machines.receive("a", "state", there());
  for (const list of [calls, events]) list.length = 0;
});

describe("the accounts of a server", () => {
  it("stand beside those of this computer, also with the same names, and go with the connection", () => {
    const limits = { m2: { accountId: "m2", updatedAt: 2 }, m1: { accountId: "m1", updatedAt: 9 } };
    machines.receive("a", "state", there({ limits, agentChoices: { claude: { models: [], modes: ["there"] } } }));
    expect(shown.accounts.map(({ id, env, name }) => [id, env, name])).toEqual([
      ["m1", "win", "Main"],
      ["m2", "ssh:a", "Main"],
      ["m3", "ssh:a", "Main"],
    ]);
    // It cannot speak for an account of this computer.
    expect(shown.limits).toEqual({ m1: { accountId: "m1", updatedAt: 1 }, m2: { accountId: "m2", updatedAt: 2 } });
    expect(shown.agentChoices.claude?.modes).toEqual(["here"]);
    machines.gone("a");
    expect(shown.accounts.map(({ id }) => id)).toEqual(["m1"]);
  });

  it("bring no limits of another account, and nothing the page could not be sent", () => {
    const accounts = [account("constructor", "linux"), account("m2", "linux")];
    machines.receive("a", "state", there({ accounts, limits: { m2: { accountId: "m1", updatedAt: 2 } } }));
    expect(structuredClone(shown).limits).toEqual({ m1: { accountId: "m1", updatedAt: 1 } });
    expect(Object.keys(shown.limits)).toEqual(["m1"]);
  });

  it("cannot take the place of one that is known already", () => {
    machines.receive("a", "state", there({ accounts: [account("m1", "linux", "/x"), account("m2", "win")] }));
    expect(shown.accounts).toEqual([account("m1", "win")]);
  });

  it("are changed where they are, also when the connection has just gone", async () => {
    await call("updateAccount", "m1", { name: "x" });
    await call("updateAccount", "m2", { name: "y" });
    machines.gone("a");
    await call("removeAccount", "m2");
    expect(calls).toEqual([
      ["own", "updateAccount", "m1", { name: "x" }],
      ["a", "updateAccount", "m2", { name: "y" }],
      ["a", "removeAccount", "m2"],
    ]);
  });

  it("are read by their own core, all at once", async () => {
    await call("refreshLimits", ["m1", "m2", "m3"], true);
    await call("refreshLimits", ["m2"]);
    expect(calls).toEqual([
      ["own", "refreshLimits", ["m1"], true],
      ["a", "refreshLimits", ["m2", "m3"], true],
      ["a", "refreshLimits", ["m2"]],
    ]);
    answer = (_method, where) => (where === "a" ? new Error("no") : null);
    expect(await call("refreshLimits", ["m1", "m2"])).toBe("no");
  });

  it("are looked for everywhere, and a server that is not connected is named", async () => {
    answer = (_method, where) => (where === "own" ? { found: 1, skipped: ["wsl:x"] } : { found: 2, skipped: [] });
    expect(await call("discoverAccounts")).toEqual({ found: 3, skipped: ["wsl:x", "ssh:b"] });
    answer = (_method, where) => (where === "own" ? { found: 1, skipped: [] } : new Error("gone"));
    expect(await call("discoverAccounts")).toEqual({ found: 1, skipped: ["ssh:a", "ssh:b"] });
  });

  it("are made and checked there under the name the server has for itself", async () => {
    answer = (method) => (method === "addAccount" ? account("m4", "linux") : { state: "ready", email: "a@b.c" });
    expect(await call("addAccount", { provider: "claude", env: "ssh:a", name: "x" })).toEqual(account("m4", "ssh:a"));
    expect(await call("checkAgent", "ssh:a", "claude", "m2")).toEqual({ state: "ready", email: "a@b.c" });
    await call("checkAgent", "win", "claude", "m1");
    expect(calls).toEqual([
      ["a", "addAccount", { provider: "claude", env: "linux", name: "x" }],
      ["a", "checkAgent", "linux", "claude", "m2"],
      ["own", "checkAgent", "win", "claude", "m1"],
    ]);
  });
});

describe("a login on a server", () => {
  it("that belongs to no project is one of this server, with everything the page does in it", async () => {
    answer = (method) => (method === "openLogin" ? login("l") : null);
    expect(await call("openLogin", "ssh:a", { provider: "claude" })).toEqual(login("l", { shell: "ssh:a" }));
    machines.receive("a", "state", there({ tabs: [login("l"), login("n", { login: undefined })] }));
    expect(shown.tabs).toEqual([login("l", { shell: "ssh:a" })]);
    await call("termWrite", "l", "code");
    machines.receive("a", "termData", { tabId: "l", data: "ok", start: 0 });
    machines.receive("b", "termData", { tabId: "l", data: "no", start: 0 });
    expect(calls.at(-1)).toEqual(["a", "termWrite", "l", "code"]);
    expect(told("termData")).toEqual([{ tabId: "l", data: "ok", start: 0 }]);
  });

  it("for a session shows its project", async () => {
    answer = () => login("l", { projectId: "p", next: { provider: "claude", view: "chat" } });
    await call("loginFor", "p", { provider: "claude", view: "chat" });
    expect(calls.map(([where, method]) => [where, method])).toEqual([
      ["a", "loginFor"],
      ["own", "setActiveProject"],
    ]);
  });
});

describe("a chat on a server", () => {
  it("comes with everything it has, and an agent with a terminal, too", () => {
    const full = chat("c", {
      ...{ accountId: "m3", sessionId: "s", model: "m", draft: "d", shelf: "e", context: 101, tasksClosed: true },
      before: [{ provider: "own:x", sessionId: "s0", mark: "k", due: "begun" }],
      switchTo: { provider: "codex" },
      waiting: [{ id: "w", text: "later" }],
      tasks: [{ id: "1", text: "a", doing: "b", status: "pending" }],
    });
    const agent = login("t", {
      ...{ projectId: "p", login: undefined, agentEnded: true, accountId: "m2" },
      agent: { provider: "claude", sessionId: "s", draft: "d", options: { model: "m" } },
      running: { sessionId: "r", cwd: "/p" },
    });
    machines.receive("a", "state", there({ tabs: [full, agent, chat("x", { projectId: "o" })] }));
    expect(shown.tabs).toEqual([full, { ...agent, shell: "ssh:a" }]);
    expect(shown.activeTabs).toEqual({ p: "c" });
  });

  it("is heard only from its server, and a piece of an unknown kind takes nothing else with it", async () => {
    const items: ChatItem[] = [
      { id: "1", type: "user", text: "hello", at: 5 },
      { id: "2", type: "tool", name: "Bash", input: { command: "ls" }, status: "done", result: "a" },
      { id: "3", type: "permission", tool: "Bash", input: {}, always: "ls" },
      { id: "4", type: "limit", resetsAt: null },
    ];
    const strange = [
      { id: "5", type: "film", url: "https://example.com" },
      { id: "6", type: "limit", resetsAt: 1e20 },
      { id: "7", type: "text", text: { bold: true } },
    ];
    machines.receive("a", "chatReset", { tabId: "c", items: [...items, ...strange], hasEarlier: false });
    machines.receive("a", "chatInfo", info);
    for (const item of [...items.slice(0, 1), ...strange]) machines.receive("a", "chatItem", { tabId: "c", item });
    machines.receive("b", "chatItem", { tabId: "c", item: items[0] });
    machines.receive("b", "chatReturned", { tabId: "c", text: "x", images: [] });
    expect(events).toEqual([
      ["chatReset", { tabId: "c", items, hasEarlier: false }],
      ["chatInfo", info],
      ["chatItem", { tabId: "c", item: items[0] }],
    ]);
    answer = () => ({ info, items: [...items, ...strange] });
    expect(await call("chatOpen", "c")).toEqual({ info, items });
    answer = () => ({ info: { ...info, commands: "all" }, items });
    expect(await call("chatOpen", "c")).toContain("does not understand");
  });

  it("changes to another account, or says what is in the way", async () => {
    const asks = { status: "merge", files: 2, links: [], backupDir: "/b" };
    answer = () => asks;
    expect(await call("chatSwitch", "c", { provider: "claude", accountId: "m3" })).toEqual(asks);
    answer = () => ({ status: "maybe" });
    expect(await call("switchAccount", "p", "m3")).toContain("does not understand");
  });

  it("cannot be answered with the tab of somebody else", async () => {
    own.tabs = [chat("mine", { projectId: "o" })];
    machines.receive("a", "state", there());
    answer = () => ({ info: { ...info, tabId: "mine" }, items: [] });
    expect(await call("chatOpen", "c")).toContain("does not understand");
    for (const tab of [chat("mine"), chat("new", { projectId: "o" }), chat("new", { projectId: "q" })]) {
      answer = () => tab;
      expect(await call("openChat", "p", {})).toContain("does not understand");
    }
    answer = () => chat("new");
    expect(await call("openChat", "p", {})).toEqual(chat("new"));
    own.tabs = [];
  });

  it("shows a question also without the fields that an agent may leave out", async () => {
    const asked = { id: "q", type: "question", questions: [{ question: "Which?", options: [{ label: "A" }] }] };
    answer = () => ({ info, items: [asked] });
    const questions = [
      { question: "Which?", header: "", multiSelect: false, options: [{ label: "A", description: "" }] },
    ];
    expect(await call("chatOpen", "c")).toEqual({ info, items: [{ ...asked, questions }] });
  });

  it("says why it gets no file of this computer", async () => {
    expect(await call("translatePaths", "c", ["C:\\a.txt"])).toContain("Copy the file to the server first");
    expect(calls).toEqual([]);
  });
});

describe("the end of the work of an agent", () => {
  const states = () => told("tabState");
  const cut = () => {
    machines.gone("a");
    events.length = 0;
  };
  const back = async (state: string, tab: ChatTab | TerminalTab = chat("c")) => {
    answer = (method) => (method === "getTabStates" ? { [tab.id]: state } : {});
    machines.ready("a", there({ tabs: [tab] }));
    await new Promise((resolve) => setTimeout(resolve));
  };

  it("is told after the connection was cut, and only once", async () => {
    machines.receive("a", "tabState", { tabId: "c", state: "working", acted: true });
    cut();
    await back("working");
    expect(states()).toEqual([{ tabId: "c", state: "working", acted: true }]);
    cut();
    await back("attention");
    expect(states()).toEqual([{ tabId: "c", state: "attention", acted: true }]);
    cut();
    await back("attention");
    expect(states()).toEqual([{ tabId: "c", state: "attention", acted: false }]);
  });

  it("is no news of a command, a login or a shell that has ended", async () => {
    const shell = login("t", { projectId: "p", login: undefined });
    const withAgent = { ...shell, agent: { provider: "claude" as const } };
    const seenWith = async (tab: TerminalTab, state: string) => {
      machines.receive("a", "state", there({ tabs: [tab] }));
      machines.receive("a", "tabState", { tabId: "t", state: "working", acted: false });
      cut();
      await back(state, tab);
      return states();
    };
    expect(await seenWith(shell, "idle")).toEqual([{ tabId: "t", state: "idle", acted: false }]);
    expect(await seenWith({ ...shell, login: true }, "idle")).toEqual([{ tabId: "t", state: "idle", acted: false }]);
    expect(await seenWith(withAgent, "exited")).toEqual([{ tabId: "t", state: "exited", acted: false }]);
    expect(await seenWith(withAgent, "idle")).toEqual([{ tabId: "t", state: "idle", acted: true }]);
  });

  it("is told if a new core knows nothing of a chat, but not as an answer", async () => {
    for (const leave of [() => machines.part("a"), () => machines.gone("a")]) {
      machines.receive("a", "state", there({ tabs: [chat("c"), chat("quiet")] }));
      machines.receive("a", "tabState", { tabId: "c", state: "attention", acted: true });
      machines.receive("a", "tabState", { tabId: "quiet", state: "idle", acted: false });
      leave();
      events.length = 0;
      answer = () => ({});
      machines.ready("a", there({ tabs: [chat("c"), chat("quiet")] }));
      await new Promise((resolve) => setTimeout(resolve));
      expect(states()).toEqual([{ tabId: "c", state: "exited", acted: false }]);
      expect(await call("getTabStates")).not.toHaveProperty("c");
    }
  });

  it("is not told of an agent that has not worked, or that has told it already", async () => {
    await back("idle");
    expect(states()).toEqual([{ tabId: "c", state: "idle", acted: false }]);
    machines.receive("a", "tabState", { tabId: "c", state: "working", acted: true });
    cut();
    const returned = back("idle");
    machines.receive("a", "tabState", { tabId: "c", state: "idle", acted: true });
    await returned;
    expect(states()).toEqual([
      { tabId: "c", state: "idle", acted: true },
      { tabId: "c", state: "idle", acted: false },
    ]);
  });
});
