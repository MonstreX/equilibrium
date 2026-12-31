import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LimitReader } from "../../src/main/accounts/limits";
import { discoverOnce } from "../../src/main/accounts/profiles";
import { TabFolders } from "../../src/main/accounts/status";
import { statusTellers } from "../../src/main/agents";
import { hasThread } from "../../src/main/agents/codex/server";
import type { Chats } from "../../src/main/chat/chats";
import { AccountDesk } from "../../src/main/ipc/accounts";
import { firstCommand } from "../../src/main/ipc/agent-commands";
import { AgentWatch } from "../../src/main/ipc/agent-watch";
import { Store } from "../../src/main/store";
import type { Terminals } from "../../src/main/terminal/terminals";
import { accountOfTab, agentOf } from "../../src/shared/accounts";
import type { Project, TabState, TerminalTab } from "../../src/shared/types";

vi.mock("../../src/main/accounts/profiles", async (original) => {
  const real = await original<typeof import("../../src/main/accounts/profiles")>();
  return { ...real, discoverOnce: vi.fn(real.discoverOnce) };
});
vi.mock("../../src/main/ipc/searches", async (original) => {
  const real = await original<typeof import("../../src/main/ipc/searches")>();
  return { ...real, isAwake: vi.fn(async (env: string) => env !== "wsl:Asleep") };
});
// The real Codex is asked in the live tests only.
vi.mock("../../src/main/agents/codex/server", async (original) => {
  const real = await original<typeof import("../../src/main/agents/codex/server")>();
  return { ...real, hasThread: vi.fn(async () => true) };
});

const root = realpathSync(mkdtempSync(join(tmpdir(), "ade-codex-")));
vi.stubEnv("USERPROFILE", root);
const project = join(root, "project");
mkdirSync(project);
for (const [name, login] of [
  [".claude", ".credentials.json"],
  [".claude-acc2", ".credentials.json"],
  [".codex", "auth.json"],
  [".codex-work", "auth.json"],
]) {
  mkdirSync(join(root, name));
  writeFileSync(join(root, name, login), "{}");
}
writeFileSync(join(root, ".codex", "AGENTS.md"), "rules");
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const ID = "019b2ad3-73d0-7670-b5d9-e04cd0000001";
const SHOWN = ID.slice(0, 26);
let number = 0;
let store: Store;
let desk: AccountDesk;
let agents: AgentWatch;
const states: Record<string, TabState> = {};
const terminals = {
  states: () => states,
  onlyOffers: () => false,
  runFirstCommand: vi.fn(),
  restart: vi.fn(async () => undefined),
};

beforeEach(async () => {
  number++;
  vi.clearAllMocks();
  store = new Store(join(root, `data-${number}`), () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "Project", path: project, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  const folders = new TabFolders(
    store,
    join(root, `run-${number}`),
    { accept: vi.fn() },
    () => undefined,
    statusTellers(),
  );
  agents = new AgentWatch(
    store,
    async () => [],
    async () => undefined,
  );
  desk = new AccountDesk(
    store,
    terminals as unknown as Terminals,
    { states: () => ({}) } as unknown as Chats,
    { refresh: async () => undefined } as unknown as LimitReader,
    folders,
    (tabId) => agents.running(tabId),
    vi.fn(),
  );
  await desk.start();
});

const own = (): Project => store.project("p");
const idOf = (name: string, provider = "codex") =>
  store.state.accounts.find((account) => account.name === name && account.provider === provider)?.id ?? "";
const profile = (tabId: string, agent: string) =>
  readFileSync(join(root, `run-${number}`, tabId, "win", agent), "utf8");
function add(more: Partial<TerminalTab> = {}): TerminalTab {
  const tab: TerminalTab = { id: "t", projectId: "p", kind: "terminal", title: "t", shell: "powershell", ...more };
  store.state.tabs.push(tab);
  return tab;
}

describe("accounts of two agents", () => {
  it("are found for both and chosen for each of them", async () => {
    expect(store.state.accounts.map(({ provider, name }) => `${provider} ${name}`).sort()).toEqual([
      "claude Main",
      "claude acc2",
      "codex Main",
      "codex work",
    ]);
    add();
    expect(await desk.handlers().switchAccount("p", idOf("work"), {})).toEqual({ status: "ok" });
    expect(own().accounts).toEqual({ codex: idOf("work") });
    expect(profile("t", "codex")).toBe(join(root, ".codex-work"));
    expect(profile("t", "claude")).toBe("");
    // The conversations of Codex are common for all projects.
    expect(realpathSync(join(root, ".codex-work", "sessions"))).toBe(join(root, ".codex", "sessions"));
  });

  it("do not disturb each other in one shell", async () => {
    const tab = add();
    const { switchAccount } = desk.handlers();
    await switchAccount("p", idOf("work"), { tabId: "t" });
    expect(tab.accountId).toBe(idOf("work"));
    // The account the project has anyway takes nothing away.
    await switchAccount("p", idOf("Main", "claude"), { tabId: "t" });
    expect(tab.accountId).toBe(idOf("work"));
    // The tab has its own account only for Codex, so for Claude it follows the project.
    await switchAccount("p", idOf("acc2", "claude"), {});
    expect(profile("t", "claude")).toBe(join(root, ".claude-acc2"));
    expect(profile("t", "codex")).toBe(join(root, ".codex-work"));
  });

  it("can both be the own ones of one shell", async () => {
    const tab = add();
    const { switchAccount, removeAccount } = desk.handlers();
    await switchAccount("p", idOf("work"), { tabId: "t" });
    await switchAccount("p", idOf("acc2", "claude"), { tabId: "t" });
    expect(profile("t", "codex")).toBe(join(root, ".codex-work"));
    expect(profile("t", "claude")).toBe(join(root, ".claude-acc2"));
    // The last choice says which one the tab shows.
    expect(accountOfTab(store.state, tab)?.name).toBe("acc2");
    await expect(removeAccount(idOf("work"))).rejects.toThrow("close the tabs");
    // Back to the account of the project, for one of them.
    await switchAccount("p", idOf("Main", "claude"), { tabId: "t" });
    expect([tab.accountId, tab.otherAccountId]).toEqual([idOf("work"), undefined]);
    expect(profile("t", "claude")).toBe("");
  });

  it("do not end the other agent before it has a conversation", async () => {
    add({ agent: { provider: "claude", sessionId: "x" } });
    agents.changed("t", true);
    agents.changed("t", false);
    // The user has typed `codex` and not sent a message yet.
    agents.changed("t", true);
    agents.shown("t", { id: SHOWN });
    states.t = "working";
    const { switchAccount } = desk.handlers();
    expect(await switchAccount("p", idOf("acc2", "claude"), {})).toEqual({ status: "ok" });
    expect(terminals.restart).not.toHaveBeenCalled();
    agents.interrupted("t");
  });

  it("do not end the other agent that comes back after a restart", async () => {
    const running = { sessionId: ID, cwd: project, provider: "codex" as const };
    add({ agent: { provider: "claude", sessionId: "x" }, running });
    // The app has typed `codex resume`, and Codex has no title yet.
    agents.changed("t", true);
    expect(agents.running("t")).toEqual({ provider: "codex", accountId: idOf("Main") });
    states.t = "idle";
    const { switchAccount } = desk.handlers();
    expect(await switchAccount("p", idOf("acc2", "claude"), {})).toEqual({ status: "ok" });
    expect(terminals.restart).not.toHaveBeenCalled();
    agents.interrupted("t");
  });

  it("restart only the agent they belong to", async () => {
    add({ id: "claude", agent: { provider: "claude", sessionId: "x" } });
    add({ id: "codex", agent: { provider: "codex" } });
    Object.assign(states, { claude: "working", codex: "idle" });
    expect(await desk.handlers().switchAccount("p", idOf("work"), {})).toEqual({ status: "ok" });
    expect(terminals.restart.mock.calls).toEqual([["codex"]]);
    const refused = desk.handlers().switchAccount("p", idOf("work"), { tabId: "claude" });
    await expect(refused).rejects.toThrow("another agent");
    // Codex was started by hand where Claude had been: neither account ends it.
    const running = { sessionId: ID, cwd: project, provider: "codex" as const };
    add({ id: "both", agent: { provider: "claude", sessionId: "y" }, running });
    Object.assign(states, { claude: "idle", both: "working" });
    terminals.restart.mockClear();
    expect(await desk.handlers().switchAccount("p", idOf("acc2", "claude"), {})).toEqual({ status: "ok" });
    expect(terminals.restart.mock.calls).toEqual([["claude"]]);
  });

  it("are found at the start also for projects of an earlier version", async () => {
    const search = vi.mocked(discoverOnce).mockClear();
    // The system does not answer, which must not be in the way of the rest.
    search.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("No answer"));
    const log = vi.spyOn(console, "error").mockReturnValue(undefined);
    store.state.projects.push({ ...own(), id: "linux", env: "wsl:Some" });
    // Looking for accounts would start this one.
    store.state.projects.push({ ...own(), id: "asleep", env: "wsl:Asleep" });
    await desk.start();
    expect(search.mock.calls.map(([, env]) => env)).toEqual(["win", "wsl:Some"]);
    expect(log).toHaveBeenCalledWith("Error: No answer");
    log.mockRestore();
  });

  it("make a new profile with the user's rules", async () => {
    const { dir } = await desk.handlers().addAccount({ provider: "codex", env: "win", name: "New" });
    expect(readFileSync(join(dir ?? "", "AGENTS.md"), "utf8")).toBe("rules");
    const tab = await desk.handlers().openLogin("win", { provider: "codex", accountId: idOf("New") });
    vi.stubEnv("SSH_CONNECTION", undefined);
    expect(await firstCommand(store, tab as TerminalTab, vi.fn(), true)).toBe("codex login");
    // On a server it would wait there for a browser that is on another computer.
    vi.stubEnv("SSH_CONNECTION", "192.0.2.1 5000 192.0.2.2 22");
    expect(await firstCommand(store, tab as TerminalTab, vi.fn(), true)).toBe("codex login --device-auth");
    // Unless the user has chosen it: then the app leads the answer of the page there.
    await desk.handlers().changeLogin(tab.id, true);
    expect(await firstCommand(store, tab as TerminalTab, vi.fn(), true)).toBe("codex login");
    await desk.handlers().changeLogin(tab.id, false);
    expect(await firstCommand(store, tab as TerminalTab, vi.fn(), true)).toBe("codex login --device-auth");
  });

  it("open a tab of Codex without a number of the conversation", async () => {
    const tab = desk.openAgent(own(), "codex", idOf("work")) as TerminalTab;
    expect(tab).toMatchObject({ title: "Codex", agent: { provider: "codex" }, accountId: idOf("work") });
    expect(tab.agent).not.toHaveProperty("sessionId");
    expect(own().provider).toBe("codex");
    expect(await firstCommand(store, tab, vi.fn())).toBe("codex");
    expect(() => desk.openAgent(own(), "claude", idOf("work"))).toThrow("another agent");
  });
});

describe("conversations of Codex in a terminal", () => {
  let watch: AgentWatch;
  const findThread = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    findThread.mockReset().mockResolvedValue(undefined);
    watch = new AgentWatch(store, async () => [], findThread);
  });
  afterEach(() => vi.useRealTimers());

  function see(context?: number): void {
    watch.shown("t", { id: SHOWN, ...(context === undefined ? {} : { context }) });
    watch.changed("t", true);
  }

  it("are remembered by the title, once they have been saved", async () => {
    const tab = add({ agent: { provider: "codex" } });
    see(12);
    expect(tab.context).toBe(12);
    // Nothing has been written yet, so there is nothing to go on with.
    expect(await watch.look("t")).toBe(false);
    findThread.mockResolvedValue({ sessionId: ID, cwd: project });
    expect(await watch.look("t")).toBe(true);
    expect(tab.agent?.sessionId).toBe(ID);
    expect(tab.running).toBeUndefined();
    // The same title again needs no question.
    findThread.mockClear();
    see(13);
    expect(await watch.look("t")).toBe(true);
    expect(findThread).not.toHaveBeenCalled();
    expect(await firstCommand(store, tab, vi.fn())).toBe(`codex resume ${ID}`);
    // The user has started another one inside of Codex.
    const other = `029b${ID.slice(4)}`;
    findThread.mockResolvedValue({ sessionId: other, cwd: project });
    watch.shown("t", { id: other.slice(0, 26) });
    await watch.look("t");
    expect(tab.agent?.sessionId).toBe(other);
  });

  it("are asked for once after a sign, not again and again", async () => {
    add();
    see();
    for (let second = 0; second < 15; second++) await vi.advanceTimersByTimeAsync(1000);
    expect(findThread).toHaveBeenCalledTimes(1);
  });

  it("go on in any shell under the account they were started with", async () => {
    await desk.handlers().switchAccount("p", idOf("work"), { tabId: add().id });
    const tab = store.state.tabs[0] as TerminalTab;
    findThread.mockResolvedValue({ sessionId: ID, cwd: root });
    see();
    expect(watch.running("t")).toEqual({ provider: "codex", accountId: idOf("work") });
    await watch.look("t");
    expect(findThread).toHaveBeenCalledWith("win", join(root, ".codex-work"), SHOWN);
    expect(tab.running).toEqual({ sessionId: ID, cwd: root, provider: "codex" });
    expect(agentOf(tab)).toBe("codex");
    expect(accountOfTab(store.state, tab)?.id).toBe(idOf("work"));
    expect(await firstCommand(store, tab, vi.fn())).toBe(`codex resume ${ID}`);
    watch.changed("t", false);
    expect(tab.running).toBeUndefined();
    expect(tab.context).toBeUndefined();
  });

  it("do not end with a new one that has no message yet", async () => {
    const tab = add();
    findThread.mockResolvedValue({ sessionId: ID, cwd: project });
    see(12);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tab.running?.sessionId).toBe(ID);
    // The user has typed `/new`.
    findThread.mockResolvedValue(undefined);
    watch.shown("t", { id: `029b${SHOWN.slice(4)}`, context: 0 });
    await vi.advanceTimersByTimeAsync(5000);
    await watch.verify();
    expect(tab.running?.provider).toBe("codex");
    expect(watch.running("t")?.provider).toBe("codex");
  });

  it("stay after a restart if Codex has not named itself yet", async () => {
    const tab = add({ running: { sessionId: ID, cwd: project, provider: "codex" } });
    const look = vi.spyOn(watch, "look");
    // The app has typed the command, and the title has not come.
    watch.changed("t", true);
    for (const attempt of [1, 2, 3, 4]) {
      vi.advanceTimersByTime(1000 * attempt);
      expect(await look.mock.results[attempt - 1].value).toBe(false);
      await new Promise((resolve) => setImmediate(resolve));
    }
    await watch.verify();
    expect(tab.running?.sessionId).toBe(ID);
  });

  it("begin anew if they are gone", async () => {
    vi.mocked(hasThread).mockResolvedValue(false);
    const tab = add({ agent: { provider: "codex", sessionId: ID } });
    expect(await firstCommand(store, tab, vi.fn())).toBe("codex");
    vi.mocked(hasThread).mockRejectedValue(new Error("Codex is not there"));
    // Codex itself will say what is wrong.
    expect(await firstCommand(store, tab, vi.fn())).toBe(`codex resume ${ID}`);
  });
});
