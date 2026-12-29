import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claudeProjectKey } from "../../src/main/env/paths";
import { firstCommand } from "../../src/main/ipc/agent-commands";
import { AgentWatch } from "../../src/main/ipc/agent-watch";
import { Store } from "../../src/main/store";
import type { TerminalTab } from "../../src/shared/types";

const root = realpathSync(mkdtempSync(join(tmpdir(), "ade-watch-")));
vi.stubEnv("USERPROFILE", root);
const profile = join(root, ".claude");
const work = join(root, "project");
const sub = join(work, "sub");
mkdirSync(sub, { recursive: true });
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const ID = "11111111-2222-4333-8444-555555555555";
const OTHER = "66666666-2222-4333-8444-555555555555";
let number = 0;
let store: Store;
let watch: AgentWatch;
const tell = vi.fn();
/** Conversations of Codex by the beginning of their numbers. */
const findThread = vi.fn(async (): Promise<{ sessionId: string; cwd: string } | undefined> => undefined);
/** The processes of every tab. */
let processes: string[];

function record(pid: number, sessionId: string, cwd: string, more: object = {}): void {
  const content = { kind: "interactive", procStart: "100", sessionId, cwd, ...more };
  writeFileSync(join(profile, "sessions", `${pid}.json`), JSON.stringify(content));
}

function add(more: Partial<TerminalTab> = {}): TerminalTab {
  const tab: TerminalTab = { id: "t", projectId: "p", kind: "terminal", title: "t", shell: "cmd", ...more };
  store.state.tabs.push(tab);
  return tab;
}

/** The agent has shown itself, and the look that follows has ended. The planned one does not come: time stands still. */
async function see(): Promise<boolean> {
  watch.changed("t", true);
  return watch.look("t");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  number++;
  rmSync(join(profile, "sessions"), { recursive: true, force: true });
  mkdirSync(join(profile, "sessions"), { recursive: true });
  processes = ["10:100"];
  store = new Store(join(root, `data-${number}`), () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "Project", path: work, env: "win" as const, color: "#000000", provider: "claude" as const },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  watch = new AgentWatch(store, async () => processes, findThread);
});
afterEach(() => vi.useRealTimers());

describe("AgentWatch", () => {
  it("looks for the conversation some time after the agent has shown itself", async () => {
    const tab = add();
    watch.changed("t", true);
    vi.advanceTimersByTime(1000);
    record(10, ID, sub);
    await vi.waitFor(() => expect(tab.running).toEqual({ sessionId: ID, cwd: sub }), { timeout: 5000 });
  });

  it("remembers an agent started by hand until it ends", async () => {
    const tab = add();
    record(9, OTHER, work);
    record(10, ID, sub);
    expect(await see()).toBe(true);
    expect(tab.running).toEqual({ sessionId: ID, cwd: sub });
    tab.context = 40;
    watch.changed("t", false);
    expect(tab.running).toBeUndefined();
    expect(tab.context).toBeUndefined();
  });

  it("knows that the agent of a tab has ended, until it runs again or the shell is a new one", () => {
    const tab = add({ agent: { provider: "claude", sessionId: ID } });
    // The first prompt of the shell comes before the agent.
    watch.changed("t", false);
    expect(tab.agentEnded).toBeUndefined();
    watch.changed("t", true);
    watch.changed("t", false);
    expect(tab.agentEnded).toBe(true);
    watch.changed("t", true);
    expect(tab.agentEnded).toBeUndefined();
    watch.changed("t", false);
    new AgentWatch(store, async () => processes, findThread);
    expect(tab.agentEnded).toBeUndefined();
  });

  it("knows the account an agent was started under, also after a switch", async () => {
    const other = join(root, ".claude-two");
    store.state.accounts.push({ id: "one", provider: "claude", env: "win", name: "One", dir: null });
    store.state.accounts.push({ id: "two", provider: "claude", env: "win", name: "Two", dir: other });
    const tab = add();
    expect(watch.running("t")).toBeUndefined();
    watch.changed("t", true);
    tab.accountId = "two";
    watch.changed("t", true);
    expect(watch.running("t")).toEqual({ provider: "claude", accountId: "one" });
    // The next one was started in a shell that still has the old profile.
    watch.changed("t", false);
    watch.changed("t", true);
    expect(watch.running("t")).toEqual({ provider: "claude", accountId: "two" });
    record(10, ID, sub);
    await watch.look("t");
    expect(watch.running("t")).toEqual({ provider: "claude", accountId: "one" });
  });

  it("remembers an agent also in a tab that was opened for a login", async () => {
    const tab = add({ accountId: "a" });
    record(10, ID, sub);
    await see();
    expect(tab.running).toEqual({ sessionId: ID, cwd: sub });
  });

  it("does not take what a killed agent has left for the process that has its number now", async () => {
    const tab = add();
    processes = ["10:900", "20:950"];
    record(10, OTHER, sub, { procStart: "100" });
    record(20, ID, sub, { procStart: "950" });
    await see();
    expect(tab.running?.sessionId).toBe(ID);
  });

  it("follows a change of the conversation in the tab of an agent", async () => {
    const tab = add({ agent: { provider: "claude", sessionId: OTHER } });
    record(10, ID, work);
    await see();
    expect(tab.agent?.sessionId).toBe(ID);
    expect(tab.running).toBeUndefined();
  });

  it("does not take a conversation of another folder for the one of the agent tab", async () => {
    const tab = add({ agent: { provider: "claude", sessionId: OTHER } });
    record(10, ID, sub);
    await see();
    expect(tab.agent?.sessionId).toBe(OTHER);
    expect(tab.running).toEqual({ sessionId: ID, cwd: sub });
  });

  it("does not remember an agent that has ended during the look", async () => {
    const tab = add();
    record(10, ID, sub);
    const look = see();
    watch.changed("t", false);
    expect(await look).toBe(true);
    expect(tab.running).toBeUndefined();
  });

  it.each([
    ["a number that is a command", { sessionId: "1; calc" }],
    ["an agent of a script", { kind: "print" }],
    ["no folder", { cwd: 5 }],
    ["no start of the process", { procStart: undefined }],
  ])("does not use a record with %s", async (_name, more) => {
    const tab = add();
    record(10, ID, sub, more);
    expect(await see()).toBe(false);
    expect(tab.running).toBeUndefined();
  });

  describe("in a shell that does not tell the end of an agent", () => {
    let tab: TerminalTab;
    beforeEach(async () => {
      tab = add();
      record(10, ID, sub);
      watch.changed("t", true);
      vi.advanceTimersByTime(1000);
      await vi.waitFor(() => expect(tab.running?.sessionId).toBe(ID), { timeout: 5000 });
    });

    it("does not forget an agent whose shell has failed with it", async () => {
      processes = [];
      watch.interrupted("t");
      await watch.verify();
      await watch.close();
      expect(tab.running?.sessionId).toBe(ID);
    });

    it("keeps the agent while its record cannot be read", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      writeFileSync(join(profile, "sessions", "10.json"), '{"pid": 1');
      await watch.verify();
      expect(tab.running?.sessionId).toBe(ID);
      // The damaged record of a process that is gone says nothing.
      processes = [];
      await watch.verify();
      expect(tab.running).toBeUndefined();
    });

    it("looks once more after a sign that came during a look", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      let finish: (found: string[]) => void = () => undefined;
      const find = vi.fn(() => new Promise<string[]>((done) => (finish = done)));
      Object.assign(watch, { findProcesses: find });
      watch.changed("t", true);
      vi.advanceTimersByTime(1000);
      await vi.waitFor(() => expect(find).toHaveBeenCalledTimes(1), { timeout: 5000 });
      record(10, OTHER, sub);
      watch.changed("t", true);
      finish(processes);
      await vi.waitFor(() => expect(find).toHaveBeenCalledTimes(2), { timeout: 5000 });
      finish(processes);
      await vi.waitFor(() => expect(tab.running?.sessionId).toBe(OTHER), { timeout: 5000 });
    });

    it("notices that the process is gone", async () => {
      await watch.verify();
      expect(tab.running?.sessionId).toBe(ID);
      processes = [];
      await watch.verify();
      expect(tab.running).toBeUndefined();
    });

    it("looks before the end of a project only at its own tabs", async () => {
      processes = [];
      await watch.lastLook(["other"]);
      expect(tab.running?.sessionId).toBe(ID);
      await watch.lastLook(["t"]);
      expect(tab.running).toBeUndefined();
    });

    it("keeps the agent if the processes cannot be read", async () => {
      const failing = vi.spyOn(console, "error").mockImplementation(() => undefined);
      Object.assign(watch, { findProcesses: () => Promise.reject(new Error("no answer")) });
      await watch.verify();
      expect(failing).toHaveBeenCalledWith(expect.stringContaining("no answer"));
      expect(tab.running?.sessionId).toBe(ID);
    });

    it("keeps the agents the app ends itself", async () => {
      await watch.close();
      processes = [];
      watch.changed("t", false);
      await watch.verify();
      expect(tab.running?.sessionId).toBe(ID);
    });

    it("forgets at the end of the app an agent the user has ended before", async () => {
      processes = [];
      await watch.close();
      expect(tab.running).toBeUndefined();
    });
  });

  it("keeps the agents ended by a shutdown of Windows, but not if it was refused", async () => {
    const tab = add();
    record(10, ID, sub);
    await see();
    watch.pause();
    watch.changed("t", false);
    expect(tab.running?.sessionId).toBe(ID);
    watch.resume();
    expect(tab.running).toBeUndefined();
  });

  describe("an agent that has ended just before the shutdown of Windows was announced", () => {
    let tab: TerminalTab;
    const clock = vi.spyOn(Date, "now");
    afterEach(() => clock.mockReset());
    afterAll(() => clock.mockRestore());
    const endAt = async (now: number) => {
      tab = add({ context: 30 });
      record(10, ID, sub);
      await see();
      clock.mockReturnValue(now);
      watch.changed("t", false);
      expect(tab.running).toBeUndefined();
    };

    it("goes on after the restart", async () => {
      await endAt(1000);
      clock.mockReturnValue(11_000);
      watch.pause();
      watch.seal();
      expect(tab).toMatchObject({ running: { sessionId: ID }, context: 30 });
    });

    it("was ended by the user if it was longer ago", async () => {
      await endAt(1000);
      clock.mockReturnValue(11_001);
      watch.pause();
      expect(tab.running).toBeUndefined();
    });

    it("was ended by the user if the shutdown is refused", async () => {
      await endAt(1000);
      watch.pause();
      clock.mockReturnValue(61_000);
      watch.resume();
      expect(tab.running).toBeUndefined();
      expect(tab.context).toBeUndefined();
      // The next shutdown is about another moment, however soon it comes.
      clock.mockReturnValue(62_000);
      watch.pause();
      expect(tab.running).toBeUndefined();
    });

    it("was ended by the user if the shutdown is announced again much later", async () => {
      await endAt(1000);
      clock.mockReturnValue(5000);
      watch.pause();
      clock.mockReturnValue(9000);
      watch.pause();
      expect(tab.running?.sessionId).toBe(ID);
      clock.mockReturnValue(35_000);
      watch.pause();
      watch.seal();
      expect(tab.running).toBeUndefined();
    });

    it("was ended by the user also if another agent runs there after the refusal", async () => {
      await endAt(1000);
      watch.pause();
      watch.changed("t", true);
      await watch.close();
      expect(tab.running).toBeUndefined();
    });

    it("was ended by the user if the app is closed without a shutdown", async () => {
      await endAt(1000);
      await watch.close();
      expect(tab.running).toBeUndefined();
    });

    it("does not take the place of an agent that runs now", async () => {
      await endAt(1000);
      record(10, OTHER, sub);
      await see();
      watch.pause();
      expect(tab.running?.sessionId).toBe(OTHER);
    });
  });

  it("forgets an agent ended after a refused shutdown if the app is closed soon", async () => {
    const tab = add();
    record(10, ID, sub);
    await see();
    watch.pause();
    watch.changed("t", false);
    await watch.close();
    expect(tab.running).toBeUndefined();
  });

  it("keeps an agent that was interrupted during a shutdown that was refused", async () => {
    const tab = add();
    record(10, ID, sub);
    await see();
    watch.pause();
    watch.changed("t", true);
    processes = [];
    watch.interrupted("t");
    watch.resume();
    await vi.advanceTimersByTimeAsync(20_000);
    await watch.verify();
    expect(tab.running?.sessionId).toBe(ID);
  });

  it("looks again after a refused shutdown if a look has ended in the meantime", async () => {
    const tab = add();
    record(10, ID, sub);
    watch.changed("t", true);
    watch.pause();
    await watch.look("t");
    expect(tab.running).toBeUndefined();
    vi.advanceTimersByTime(1000);
    await vi.waitFor(() => expect(watch).toMatchObject({ present: new Map([["t", { state: "done" }]]) }));
    watch.resume();
    vi.advanceTimersByTime(1000);
    await vi.waitFor(() => expect(tab.running?.sessionId).toBe(ID), { timeout: 5000 });
  });

  it("goes on later with a conversation whose folder cannot be reached now", async () => {
    const running = { sessionId: ID, cwd: "Q:\\not connected\\project" };
    const tab = add({ running });
    const said = vi.fn();
    expect(await firstCommand(store, tab, said)).toBeUndefined();
    expect(tab.running).toEqual(running);
    expect(said).toHaveBeenCalledWith(expect.stringMatching(/is not available.*claude --resume 1111/));

    tab.running = { sessionId: ID, cwd: join(root, "deleted") };
    expect(await firstCommand(store, tab, said)).toBeUndefined();
    expect(tab.running).toBeUndefined();
    expect(said).toHaveBeenLastCalledWith(expect.stringContaining("no longer exists"));
  });

  it("finds the conversation in the main profile also if that is off the list", async () => {
    const other = join(root, ".claude-off");
    mkdirSync(other, { recursive: true });
    const folder = join(profile, "projects", claudeProjectKey(sub));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${OTHER}.jsonl`), "");
    store.state.accounts.push({ id: "o", provider: "claude", env: "win", name: "Off", dir: other });
    store.state.projects[0].accounts.claude = "o";
    const said = vi.fn();
    expect(await firstCommand(store, add({ running: { sessionId: OTHER, cwd: sub } }), said)).toBeUndefined();
    expect(said).toHaveBeenCalledWith(expect.stringContaining("“Main”"));
  });

  it("changes nothing any more when Windows really ends", async () => {
    const tab = add();
    record(10, ID, sub);
    await see();
    watch.pause();
    watch.changed("t", false);
    watch.seal();
    watch.resume();
    await watch.close();
    expect(tab.running?.sessionId).toBe(ID);
  });

  it("tells the user where the conversation is if it belongs to another account", async () => {
    const other = join(root, ".claude-other");
    const folder = join(other, "projects", claudeProjectKey(sub));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${ID}.jsonl`), "");
    store.state.accounts.push({ id: "o", provider: "claude", env: "win", name: "Other", dir: other });
    const tab = add({ running: { sessionId: ID, cwd: sub } });
    const said = vi.fn();
    expect(await firstCommand(store, tab, said)).toBeUndefined();
    expect(said).toHaveBeenCalledWith(expect.stringMatching(/“Other”.*claude --resume 1111/));
  });

  it("starts the tab with the conversation only if it is there", async () => {
    const tab = add({ running: { sessionId: ID, cwd: sub } });
    const folder = join(profile, "projects", claudeProjectKey(sub));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${ID}.jsonl`), "");
    expect(await firstCommand(store, tab, tell)).toBe(`claude --resume ${ID}`);
    rmSync(join(folder, `${ID}.jsonl`));
    tab.context = 40;
    expect(await firstCommand(store, tab, tell)).toBeUndefined();
    expect(tab.running).toBeUndefined();
    expect(tab.context).toBeUndefined();
  });

  it("goes back to the conversation of the agent tab if the other one is not there", async () => {
    const tab = add({ agent: { provider: "claude", sessionId: OTHER }, running: { sessionId: ID, cwd: sub } });
    expect(await firstCommand(store, tab, tell)).toBe(`claude --session-id ${OTHER}`);
    expect(tab.running).toBeUndefined();
  });
});
