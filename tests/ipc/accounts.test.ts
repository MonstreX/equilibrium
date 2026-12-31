import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LimitReader } from "../../src/main/accounts/limits";
import { TabFolders } from "../../src/main/accounts/status";
import { moduleOf, statusTellers } from "../../src/main/agents";
import type { Chats } from "../../src/main/chat/chats";
import { claudeProjectKey } from "../../src/main/env/paths";
import { AccountDesk } from "../../src/main/ipc/accounts";
import { firstCommand } from "../../src/main/ipc/agent-commands";
import { restCommands } from "../../src/main/ipc/commands";
import { Store } from "../../src/main/store";
import type { Terminals } from "../../src/main/terminal/terminals";
import type { Project, TabState, TerminalTab } from "../../src/shared/types";

// The systems of the person at the computer have nothing to do with it.
vi.mock("../../src/main/env/run", async (original) => ({
  ...(await original<typeof import("../../src/main/env/run")>()),
  listDistros: async () => ["Asleep"],
  runningDistros: async () => [],
}));

const root = realpathSync(mkdtempSync(join(tmpdir(), "ade-desk-")));
vi.stubEnv("USERPROFILE", root);
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const [main, second] = [".claude", ".claude-acc2"].map((name) => join(root, name));
for (const profile of [main, second]) {
  mkdirSync(profile);
  writeFileSync(join(profile, ".credentials.json"), "{}");
}

let number = 0;
let store: Store;
let desk: AccountDesk;
let project: Project;
const refresh = vi.fn(async (_ids: string[]) => undefined);
const states: Record<string, TabState> = {};
const terminals = {
  states: () => states,
  onlyOffers: vi.fn((_tabId: string) => false),
  hasFailed: vi.fn((_tabId: string) => false),
  runFirstCommand: vi.fn(),
  restart: vi.fn(async () => undefined),
};
const chatStates: Record<string, TabState> = {};
const chats = { states: () => chatStates, restart: vi.fn(async () => undefined) };

const folders = () =>
  new TabFolders(store, join(root, `run-${number}`), { accept: vi.fn() }, () => undefined, statusTellers());
/** Accounts of the agents typed in the terminals. */
const agentIn = vi.fn((_tabId: string): { accountId?: string } | undefined => undefined);

function newDesk(): AccountDesk {
  return new AccountDesk(
    store,
    terminals as unknown as Terminals,
    chats as unknown as Chats,
    { refresh } as unknown as LimitReader,
    folders(),
    agentIn,
    vi.fn(),
  );
}

beforeEach(async () => {
  number++;
  vi.clearAllMocks();
  store = new Store(join(root, `data-${number}`), () => undefined);
  const path = join(root, `project-${number}`);
  mkdirSync(path);
  project = {
    ...{ id: "p", name: "Project", path, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  };
  store.state.projects.push(project);
  desk = newDesk();
  await desk.start();
});

const accounts = () => store.state.accounts.map(({ name }) => name);
const idOf = (name: string) => store.state.accounts.find((account) => account.name === name)?.id ?? "";
const profileFile = (tabId: string) => join(root, `run-${number}`, tabId, "win", "claude");
const profileOf = (tabId: string) => readFileSync(profileFile(tabId), "utf8");
const shellTab = (id: string, more: Partial<TerminalTab> = {}): TerminalTab => ({
  ...{ id, projectId: "p", kind: "terminal", title: id, shell: "powershell" },
  ...more,
});

describe("AccountDesk", () => {
  it("does not take off the list the default account a project uses without a choice", async () => {
    expect(accounts()).toEqual(["Main", "acc2"]);
    await expect(desk.handlers().removeAccount(idOf("Main"))).rejects.toThrow("Project");
    await desk.handlers().removeAccount(idOf("acc2"));
    expect(accounts()).toEqual(["Main"]);
  });

  it("does not take away an account a chat waits for", async () => {
    const switchTo = { provider: "claude", accountId: idOf("acc2") } as const;
    store.state.tabs.push({ id: "c", projectId: "p", kind: "chat", title: "Shop", provider: "claude", switchTo });
    await expect(desk.handlers().removeAccount(idOf("acc2"))).rejects.toThrow("Shop");
  });

  it("changes the account of a chat after the changes that are under way", async () => {
    for (const id of ["a", "b"])
      store.state.tabs.push({ id, projectId: "p", kind: "chat", title: id, provider: "claude" });
    Object.assign(store.tab("a"), { switchTo: { provider: "claude", accountId: idOf("Main") } });
    const others = desk.handlers().shareAccount("p", idOf("acc2"), {});
    let isUnderWay = false;
    const both = ["a", "b"].map((id) =>
      desk.whenFree("p", idOf("acc2"), async () => {
        expect(isUnderWay).toBe(false);
        isUnderWay = true;
        expect(await desk.switchTab(id, idOf("acc2"))).toEqual({ status: "ok" });
        isUnderWay = false;
      }),
    );
    await Promise.all([others, ...both]);
    // The newer choice counts.
    expect(store.tab("a")).not.toHaveProperty("switchTo");
    expect(store.state.tabs).toMatchObject(Array(2).fill({ accountId: idOf("acc2") }));
  });

  it("believes only the command of the login itself that the login has ended well", async () => {
    const { loginFor, checkLogin } = desk.handlers();
    const next = { provider: "claude", accountId: idOf("Main"), view: "chat" } as const;
    const { id } = await loginFor("p", next);
    // The shell is ready, but the login has not begun.
    desk.tabState(id, "idle");
    expect(await checkLogin(id)).not.toHaveProperty("isOver");
    const run = (hasFailed: boolean, end: TabState = "idle") => {
      terminals.hasFailed.mockReturnValueOnce(hasFailed);
      desk.tabState(id, "working");
      desk.tabState(id, end);
      terminals.hasFailed.mockReset().mockReturnValue(false);
    };
    // The agent may count its old login as valid, but the new one has failed or was given up.
    run(true);
    expect(await checkLogin(id)).not.toHaveProperty("isOver");
    // Another command, for example `cls`, and the end of the shell.
    run(false);
    run(false, "exited");
    expect(await checkLogin(id)).not.toHaveProperty("isOver");
    const { id: ended } = await loginFor("p", next);
    desk.tabState(ended, "working");
    desk.tabState(ended, "exited");
    expect(await checkLogin(ended)).not.toHaveProperty("isOver");
  });

  it("tells whether the command of the login had ended when the agent was asked", async () => {
    const { loginFor, checkLogin } = desk.handlers();
    const next = { provider: "claude", accountId: idOf("Main"), view: "chat" } as const;
    const { id } = await loginFor("p", next);
    expect(await checkLogin(id)).not.toHaveProperty("isOver");
    states[id] = "working";
    desk.tabState(id, "working");
    const during = checkLogin(id);
    states[id] = "idle";
    desk.tabState(id, "idle");
    expect(await during).not.toHaveProperty("isOver");
    expect(await checkLogin(id)).toHaveProperty("isOver", true);
  });

  it.each<[TabState, TabState]>([
    ["working", "idle"],
    ["working", "exited"],
    ["working", "error"],
  ])("ends the way through the browser with the command of the login: %s, then %s", async (first, end) => {
    const { loginFor, changeLogin, checkLogin } = desk.handlers();
    const { id } = await loginFor("p", { provider: "codex", view: "chat" });
    const byBrowser = () => (store.tab(id) as TerminalTab).next?.byBrowser;
    desk.tabState(id, "working");
    // The command with the code ends for the new one, and that says nothing about the login.
    terminals.restart.mockImplementationOnce(async () => {
      desk.tabState(id, "idle");
      desk.tabState(id, "exited");
      return undefined;
    });
    await changeLogin(id, true);
    expect(byBrowser()).toBe(true);
    expect(await checkLogin(id)).not.toHaveProperty("isOver");
    desk.tabState(id, "idle");
    desk.tabState(id, first);
    expect(byBrowser()).toBe(true);
    desk.tabState(id, end);
    expect(byBrowser()).toBeUndefined();
    expect((store.tab(id) as TerminalTab).next).toMatchObject({ provider: "codex", view: "chat" });
  });

  it("ends the way through the browser if the login does not even begin", async () => {
    const { loginFor, changeLogin } = desk.handlers();
    const { id } = await loginFor("p", { provider: "codex", view: "chat" });
    const byBrowser = () => (store.tab(id) as TerminalTab).next?.byBrowser;
    // The shell ends before its first command.
    await changeLogin(id, true);
    desk.tabState(id, "idle");
    expect(byBrowser()).toBe(true);
    desk.tabState(id, "exited");
    expect(byBrowser()).toBeUndefined();
    // The shell cannot be started at all.
    terminals.restart.mockImplementationOnce(async () => {
      states[id] = "error";
      desk.tabState(id, "error");
      return undefined;
    });
    await changeLogin(id, true);
    expect(byBrowser()).toBeUndefined();
  });

  it("logs in without a project, one login at a time", async () => {
    store.state.projects = [];
    const { openLogin, checkLogin } = desk.handlers();
    const who = { provider: "claude", accountId: idOf("acc2") } as const;
    const tab = await openLogin("win", who);
    expect(tab).toMatchObject({ projectId: "", kind: "terminal", login: true, accountId: who.accountId });
    expect(await openLogin("win", { provider: "claude" })).toBe(tab);
    expect(store.state.tabs).toEqual([tab]);
    expect(await checkLogin(tab.id)).toMatchObject({ accountId: who.accountId });
    // The account is in use as long as its login is open.
    await expect(desk.handlers().removeAccount(who.accountId)).rejects.toThrow(tab.title);
    store.state.tabs = [];
    expect(() => openLogin("win", { provider: "codex", accountId: who.accountId })).toThrow();
    expect(() => openLogin("wsl:Asleep", who)).toThrow();
    expect(store.state.tabs).toEqual([]);
  });

  it("changes the name and the sign of an account apart from each other", async () => {
    const { updateAccount } = desk.handlers();
    const id = idOf("acc2");
    await updateAccount(id, { letters: "W", color: "#5b8def" });
    expect(store.account(id)).toMatchObject({ name: "acc2", letters: "W", color: "#5b8def" });
    expect(store.account(id)).not.toHaveProperty("renamed");
    await updateAccount(id, { name: "Work", letters: "" });
    expect(store.account(id)).toMatchObject({ name: "Work", renamed: true, letters: undefined, color: "#5b8def" });
  });

  it("starts no system of WSL to read limits unless the user asks", async () => {
    store.state.accounts.push({ id: "far", provider: "claude", env: "wsl:Asleep", name: "far", dir: null });
    refresh.mockClear();
    const { refreshLimits } = desk.handlers();
    await refreshLimits(["far", idOf("Main")], false);
    expect(refresh.mock.calls).toEqual([[[idOf("Main")], false]]);
    await refreshLimits(["far"], true);
    expect(refresh.mock.lastCall).toEqual([["far"], true]);
  });

  it("reads no limits of an agent that is switched off unless the user asks", async () => {
    store.state.settings.agentsOff = ["claude"];
    store.state.tabs.push(shellTab("t", { accountId: idOf("acc2") }));
    refresh.mockClear();
    await desk.start();
    await desk.projectAdded(project);
    expect(refresh.mock.calls.flatMap(([ids]) => ids)).toEqual([]);
    store.state.settings.agentsOff = [];
    await desk.start();
    expect(refresh.mock.calls.flatMap(([ids]) => ids)).toEqual([idOf("Main"), idOf("acc2")]);
  });

  it("finds the account after the first answer if the user has logged in only later", async () => {
    const login = join(root, ".claude", ".credentials.json");
    const other = join(root, ".claude-acc2", ".credentials.json");
    for (const file of [login, other]) renameSync(file, `${file}.away`);
    store.state.accounts = [];
    store.state.searched = [];
    store.state.tabs.push({ id: "c", projectId: "p", kind: "chat", title: "c", provider: "claude" });
    const answers = () => {
      desk.tabState("c", "working");
      desk.tabState("c", "idle");
    };
    try {
      await desk.start();
      expect(accounts()).toEqual([]);
    } finally {
      for (const file of [login, other]) renameSync(`${file}.away`, file);
    }
    refresh.mockClear();
    answers();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledWith([idOf("Main")], false));
    expect(accounts()).toEqual(["Main", "acc2"]);
    // What the user takes off the list then stays off.
    await desk.handlers().removeAccount(idOf("acc2"));
    answers();
    await newDesk().start();
    expect(accounts()).toEqual(["Main"]);
  });

  it("does not bring back accounts the user has taken off the list", async () => {
    store.state.projects = [];
    for (const name of accounts()) await desk.handlers().removeAccount(idOf(name));
    await newDesk().start();
    expect(accounts()).toEqual([]);
    // A system that is stopped is named and not started.
    expect(await desk.handlers().discoverAccounts()).toEqual({ found: 2, skipped: ["wsl:Asleep"] });
  });

  it("forces the reading of the limits only for the login itself", async () => {
    const id = idOf("acc2");
    const tab = await desk.handlers().openLogin("win", { provider: "claude", accountId: id });
    const command = () => {
      desk.tabState(tab.id, "working");
      desk.tabState(tab.id, "idle");
    };
    refresh.mockClear();
    command();
    command();
    expect(refresh.mock.calls).toEqual([
      [[id], true],
      [[id], false],
    ]);
  });

  it("opens the login that a session needs, and tells when the session can begin", async () => {
    const { loginFor, checkLogin, forgetNext } = desk.handlers();
    const claude = moduleOf("claude");
    vi.spyOn(claude, "isInstalled").mockResolvedValue(true);
    if (!claude.accounts) throw new Error("no accounts");
    const accountId = idOf("acc2");
    const status = vi.spyOn(claude.accounts, "status").mockResolvedValue({ accountId, loggedIn: false });
    const next = { provider: "claude", accountId, view: "chat" } as const;
    const tab = (await loginFor("p", next)) as TerminalTab;
    expect(tab).toMatchObject({ login: true, accountId, next, title: "Login: acc2" });
    expect(await firstCommand(store, tab, vi.fn(), true)).toBe("claude auth login");
    expect(await checkLogin(tab.id)).toEqual({ state: "loggedOut", accountId });
    status.mockResolvedValue({ accountId, loggedIn: true });
    expect(await checkLogin(tab.id)).toEqual({ state: "ready", accountId });
    await forgetNext(tab.id);
    expect(store.tab(tab.id)).not.toHaveProperty("next");
    await expect(checkLogin(tab.id)).rejects.toThrow();
    vi.restoreAllMocks();
  });

  it("can be cancelled while the account is still being looked for", async () => {
    const claude = moduleOf("claude");
    vi.spyOn(claude, "isInstalled").mockResolvedValue(false);
    store.state.accounts = [];
    store.state.searched = [];
    const { loginFor, checkLogin, forgetNext } = desk.handlers();
    const tab = await loginFor("p", { provider: "claude", view: "chat" });
    const checked = checkLogin(tab.id);
    await forgetNext(tab.id);
    expect(await checked).toMatchObject({ state: "missing" });
    vi.restoreAllMocks();
  });

  it("does not wait for a session any more after a new start of the app", async () => {
    const next = { provider: "claude", view: "chat" } as const;
    store.state.tabs.push(
      shellTab("t", { login: true, next }),
      shellTab("other", { projectId: "q", login: true, next }),
    );
    restCommands(store, "p");
    expect(store.tab("t")).not.toHaveProperty("next");
    expect(store.tab("other")).toHaveProperty("next");
    restCommands(store);
    expect(store.tab("other")).not.toHaveProperty("next");
  });

  it("finds the account that the first login of an agent makes", async () => {
    const claude = moduleOf("claude");
    vi.spyOn(claude, "isInstalled").mockResolvedValue(true);
    if (!claude.accounts) throw new Error("no accounts");
    vi.spyOn(claude.accounts, "status").mockResolvedValue({ accountId: "", loggedIn: true });
    store.state.accounts = [];
    store.state.searched = [];
    const { loginFor, checkLogin } = desk.handlers();
    const tab = (await loginFor("p", { provider: "claude", view: "terminal" })) as TerminalTab;
    expect(tab).toMatchObject({ login: true, title: "Login: Claude" });
    expect(await firstCommand(store, tab, vi.fn(), true)).toBe("claude auth login");
    expect(await checkLogin(tab.id)).toEqual({ state: "ready", accountId: idOf("Main") });
    vi.restoreAllMocks();
  });

  it("refuses a login under an account of another agent or system", async () => {
    store.state.accounts.push({ id: "far", provider: "claude", env: "wsl:Asleep", name: "far", dir: null });
    const { loginFor } = desk.handlers();
    const under = (provider: string, accountId: string) => async () =>
      loginFor("p", { provider: provider as "claude", accountId, view: "chat" });
    await expect(under("codex", idOf("Main"))()).rejects.toThrow("another agent");
    await expect(under("claude", "far")()).rejects.toThrow("another environment");
    expect(store.state.tabs).toEqual([]);
  });

  it("switches the account, and merges conversations only into the place it has named", async () => {
    store.state.tabs.push(shellTab("s"));
    const key = claudeProjectKey(project.path);
    mkdirSync(join(second, "projects", key), { recursive: true });
    writeFileSync(join(second, "projects", key, "a.jsonl"), "a");
    const switchTo = (options?: { merge: boolean }) => desk.handlers().switchAccount("p", idOf("acc2"), options);
    // An answer to a question that was never asked is not a consent.
    const offer = await switchTo({ merge: true });
    if (offer.status !== "merge") throw new Error("Nothing was asked");
    expect(project.accounts.claude).toBeUndefined();
    expect(existsSync(profileFile("s"))).toBe(false);
    expect(await switchTo({ merge: true })).toEqual({ status: "ok" });
    expect(readFileSync(join(offer.backupDir, "a.jsonl"), "utf8")).toBe("a");
    expect(readFileSync(join(main, "projects", key, "a.jsonl"), "utf8")).toBe("a");
    expect(project.accounts.claude).toBe(idOf("acc2"));
    expect(profileOf("s")).toBe(second);
  });

  it("leaves a tab alone whose agent was only offered, whatever runs in it", async () => {
    store.state.tabs.push(shellTab("s", { agent: { provider: "claude", sessionId: "1" } }));
    states.s = "working";
    const switchTo = () => desk.handlers().switchAccount("p", idOf("acc2"), {});
    expect(await switchTo()).toEqual({ status: "busy" });
    terminals.onlyOffers.mockReturnValue(true);
    expect(await switchTo()).toEqual({ status: "ok" });
    expect(terminals.restart).not.toHaveBeenCalled();
    // The offered command would start under the new account.
    expect(profileOf("s")).toBe(second);
    terminals.onlyOffers.mockReturnValue(false);
    delete states.s;
  });

  it("does not switch to one account twice at the same time", async () => {
    const { switchAccount } = desk.handlers();
    const first = switchAccount("p", idOf("acc2"), {});
    await expect(switchAccount("p", idOf("acc2"), {})).rejects.toThrow("already being connected");
    await desk.settled();
    expect(project.accounts.claude).toBe(idOf("acc2"));
    expect(await first).toEqual({ status: "ok" });
    expect(await switchAccount("p", idOf("acc2"), {})).toEqual({ status: "ok" });
  });

  it("keeps an account in the list while a project is being switched to it", async () => {
    const { switchAccount, removeAccount } = desk.handlers();
    const switched = switchAccount("p", idOf("acc2"), {});
    await expect(removeAccount(idOf("acc2"))).rejects.toThrow("being switched");
    expect(await switched).toEqual({ status: "ok" });
    expect(accounts()).toContain("acc2");
  });

  it("keeps an account in the list while a tab of its login is open", async () => {
    const { removeAccount } = desk.handlers();
    const accountId = idOf("acc2");
    store.state.tabs.push({
      ...{ id: "login", projectId: "p", kind: "terminal", title: "Login: acc2", shell: "powershell" },
      accountId,
    });
    await expect(removeAccount(accountId)).rejects.toThrow("Login: acc2");
    expect(accounts()).toContain("acc2");
    // The same while an agent works under it that was typed before a switch.
    store.state.tabs = [shellTab("typed")];
    agentIn.mockReturnValueOnce({ accountId });
    await expect(removeAccount(accountId)).rejects.toThrow("typed");
    store.state.tabs = [];
    await removeAccount(accountId);
    expect(accounts()).not.toContain("acc2");
  });

  it("takes an account off the list that only a project has as its choice", async () => {
    const { removeAccount, switchAccount } = desk.handlers();
    const accountId = idOf("acc2");
    // A tab without an account of its own works under it.
    store.state.tabs = [shellTab("agent", { agent: { provider: "claude" } }), shellTab("free")];
    await switchAccount("p", accountId, {});
    expect(profileOf("free")).toBe(second);
    await expect(removeAccount(accountId)).rejects.toThrow("agent (Project)");
    expect(project.accounts.claude).toBe(accountId);
    store.state.tabs = [
      shellTab("agent", { agent: { provider: "claude" }, accountId: idOf("Main") }),
      shellTab("free"),
      // It works in another system, so not under this account.
      shellTab("linux", { shell: "wsl:Test", running: { provider: "claude", sessionId: "one", cwd: "/" } }),
    ];
    await removeAccount(accountId);
    expect(accounts()).not.toContain("acc2");
    expect(project.accounts).toEqual({});
    // An agent typed in the open shell starts under the default account now.
    expect(profileOf("free")).toBe("");
  });

  it("does not switch one project to two accounts at the same time", async () => {
    const { switchAccount } = desk.handlers();
    const first = switchAccount("p", idOf("acc2"), {});
    await expect(switchAccount("p", idOf("Main"), {})).rejects.toThrow("already being switched");
    expect(await first).toEqual({ status: "ok" });
    expect(project.accounts.claude).toBe(idOf("acc2"));
  });

  it("asks also if the answer has begun during the switch, and restarts a tab opened meanwhile", async () => {
    const tab = (id: string): TerminalTab => ({
      ...{ id, projectId: "p", kind: "terminal", title: id, shell: "powershell" },
      agent: { provider: "claude", sessionId: id },
    });
    store.state.tabs.push(tab("early"));
    Object.assign(states, { early: "idle" });
    const switchTo = (options?: { stop: boolean }) => desk.handlers().switchAccount("p", idOf("acc2"), options);
    const switched = switchTo();
    Object.assign(states, { early: "working" });
    expect(await switched).toEqual({ status: "busy" });
    expect(project.accounts.claude).toBeUndefined();
    expect(terminals.restart).not.toHaveBeenCalled();

    const again = switchTo({ stop: true });
    store.state.tabs.push(tab("late"));
    Object.assign(states, { late: "idle" });
    expect(await again).toEqual({ status: "ok" });
    expect(terminals.restart.mock.calls).toEqual([["early"], ["late"]]);
  });

  it("restarts only the agents of the project, and not in the middle of an answer", async () => {
    const tab = (id: string, agent: boolean): TerminalTab => ({
      ...{ id, projectId: "p", kind: "terminal", title: id, shell: "powershell" },
      ...(agent ? { agent: { provider: "claude", sessionId: id } } : {}),
    });
    store.state.tabs.push(tab("agent", true), tab("server", false));
    Object.assign(states, { agent: "working", server: "working" });
    const switchTo = (options?: { stop: boolean }) => desk.handlers().switchAccount("p", idOf("acc2"), options);
    expect(await switchTo()).toEqual({ status: "busy" });
    expect(await switchTo({ stop: true })).toEqual({ status: "ok" });
    expect(terminals.restart.mock.calls).toEqual([["agent"]]);
  });

  it("switches one tab alone, and leaves it out when the project is switched", async () => {
    const agent = { provider: "claude", sessionId: "x" } as const;
    store.state.tabs.push(shellTab("one", { agent }), shellTab("two", { agent }));
    Object.assign(states, { one: "idle", two: "working" });
    const { switchAccount } = desk.handlers();
    const [first, second_] = [store.state.tabs[0], store.state.tabs[1]] as TerminalTab[];
    // The other tab answers, but that does not matter.
    expect(await switchAccount("p", idOf("acc2"), { tabId: "one" })).toEqual({ status: "ok" });
    expect([first.accountId, second_.accountId, project.accounts.claude]).toEqual([idOf("acc2"), undefined, undefined]);
    expect(profileOf("one")).toBe(second);
    expect(terminals.restart.mock.calls).toEqual([["one"]]);

    terminals.restart.mockClear();
    Object.assign(states, { one: "working", two: "idle" });
    await switchAccount("p", idOf("Main"), {});
    expect(terminals.restart.mock.calls).toEqual([["two"]]);
    // With the account of the project again, the tab follows it.
    await switchAccount("p", idOf("Main"), { tabId: "one", stop: true });
    expect(first.accountId).toBeUndefined();
    expect(profileOf("one")).toBe("");
  });

  it("makes the conversations common before a tab is opened under another account", async () => {
    const { shareAccount, removeAccount } = desk.handlers();
    expect(await shareAccount("p", idOf("acc2"), {})).toEqual({ status: "ok" });
    expect(project.accounts.claude).toBeUndefined();
    const key = claudeProjectKey(project.path);
    expect(realpathSync(join(second, "projects", key))).toBe(realpathSync(join(main, "projects", key)));

    const tab = desk.openAgent(project, "claude", idOf("acc2"));
    expect(tab).toMatchObject({ accountId: idOf("acc2") });
    expect(desk.openAgent(project, "claude", idOf("Main"))).not.toHaveProperty("accountId");
    await expect(removeAccount(idOf("acc2"))).rejects.toThrow("First close");
  });

  it("restarts the chats of the project as well", async () => {
    for (const id of ["open", "ended"]) {
      store.state.tabs.push({ id, projectId: "p", kind: "chat", title: id, provider: "claude" });
    }
    Object.assign(chatStates, { open: "attention", ended: "exited" });
    const switchTo = (options?: { stop: boolean }) => desk.handlers().switchAccount("p", idOf("acc2"), options);
    expect(await switchTo()).toEqual({ status: "busy" });
    chatStates.open = "background";
    expect(await switchTo()).toEqual({ status: "busy" });
    expect(await switchTo({ stop: true })).toEqual({ status: "ok" });
    expect(chats.restart.mock.calls).toEqual([["open"]]);
  });

  it("switches everything else if a shell of a system that is gone belongs to the project", async () => {
    const agent = { provider: "claude", sessionId: "x" } as const;
    store.state.tabs.push(shellTab("gone", { shell: "wsl:ade-none" }), shellTab("agent", { agent }));
    Object.assign(states, { agent: "idle" });
    // The start of the app reads the limits as well.
    refresh.mockClear();
    await newDesk().start();
    expect(refresh.mock.calls).toEqual([[[idOf("Main")], false]]);
    expect(await desk.handlers().switchAccount("p", idOf("acc2"), {})).toEqual({ status: "ok" });
    expect(terminals.restart.mock.calls).toEqual([["agent"]]);
    expect(profileOf("agent")).toBe(second);
  });

  it("restarts the agents also if a tab cannot be prepared", async () => {
    const agent = { provider: "claude", sessionId: "x" } as const;
    store.state.tabs.push(shellTab("bad"), shellTab("agent", { agent }));
    Object.assign(states, { agent: "idle" });
    // A file stands where the folder of the tab has to be.
    mkdirSync(join(root, `run-${number}`), { recursive: true });
    writeFileSync(join(root, `run-${number}`, "bad"), "");
    await expect(desk.handlers().switchAccount("p", idOf("acc2"), {})).rejects.toThrow();
    expect(terminals.restart.mock.calls).toEqual([["agent"]]);
  });
});

describe("firstCommand", () => {
  it("goes on with a conversation that is saved under the folder a link leads to", async () => {
    const tab: TerminalTab = {
      ...{ id: "t", projectId: "p", kind: "terminal", title: "t", shell: "powershell" },
      agent: { provider: "claude", sessionId: "s1" },
    };
    expect(await firstCommand(store, tab, vi.fn())).toBe("claude --session-id s1");
    const folder = join(main, "projects", claudeProjectKey(project.path));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "s1.jsonl"), "");
    expect(await firstCommand(store, tab, vi.fn())).toBe("claude --resume s1");
  });

  it("says that nobody knows the conversation an agent without accounts has had in a terminal", async () => {
    const tab: TerminalTab = {
      ...{ id: "t", projectId: "p", kind: "terminal", title: "Mine", shell: "powershell" },
      agent: { provider: "opencode" },
    };
    const tell = vi.fn();
    expect(await firstCommand(store, tab, tell, true)).toBe("opencode");
    expect(tell).not.toHaveBeenCalled();
    expect(await firstCommand(store, tab, tell)).toBe("opencode");
    expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Mine"));
    tab.agent = { provider: "opencode", sessionId: "ses_1" };
    expect(await firstCommand(store, tab, vi.fn())).toBe("opencode --session ses_1");
  });

  it("logs in only when the user asks for it, not when the tab comes back", async () => {
    const tab: TerminalTab = {
      ...{ id: "t", projectId: "p", kind: "terminal", title: "t", shell: "powershell" },
      ...{ accountId: idOf("acc2"), login: true },
    };
    expect(await firstCommand(store, tab, vi.fn(), true)).toBe("claude auth login");
    expect(await firstCommand(store, tab, vi.fn())).toBeUndefined();
  });

  it("runs the saved command of a tab, also after an agent was used there", async () => {
    store.project("p").commands = [{ id: "dev", name: "Сервер", command: "npm run dev", shell: "powershell" }];
    const id = "11111111-2222-4333-8444-555555555555";
    const folder = join(main, "projects", claudeProjectKey(project.path));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${id}.jsonl`), "");
    const tab: TerminalTab = {
      ...{ id: "t", projectId: "p", kind: "terminal", title: "t", shell: "powershell", commandId: "dev" },
      running: { sessionId: id, cwd: project.path },
    };
    expect(await firstCommand(store, tab, vi.fn(), true)).toBe("npm run dev");
    expect(tab).not.toHaveProperty("running");
  });

  it("goes on with a conversation of the account the tab was opened for, not of the project's one", async () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const account = store.account(idOf("acc2"));
    const folder = join(account.dir ?? "", "projects", claudeProjectKey(project.path));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${id}.jsonl`), "");
    const tab: TerminalTab = {
      ...{ id: "t", projectId: "p", kind: "terminal", title: "t", shell: "powershell" },
      ...{ accountId: account.id, running: { sessionId: id, cwd: project.path } },
    };
    const tell = vi.fn();
    expect(await firstCommand(store, tab, tell)).toBe(`claude --resume ${id}`);
    expect(tell).not.toHaveBeenCalled();
  });
});
