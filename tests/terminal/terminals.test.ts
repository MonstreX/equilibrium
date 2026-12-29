import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TabProcesses as Jobs } from "../../src/main/env/host";
import { openTerminalTab, removeTab } from "../../src/main/ipc/tabs";
import { Store } from "../../src/main/store";
import { Terminals } from "../../src/main/terminal/terminals";
import type { TerminalTab } from "../../src/shared/types";
import { FakePty } from "./fake-pty";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node-pty", () => ({ spawn }));
vi.mock("../../src/main/env/stop", () => ({
  TAB_VARIABLE: "ADE_TAB",
  stopTab: (jobs: Jobs, tab: string) => jobs.stop(tab),
}));

const SIZE = { cols: 80, rows: 24 };
const title = (text: string) => `\u001b]0;${text}\u0007`;
const PROMPT = "\u001b]133;D\u0007\u001b]133;A\u0007C:\\>\u001b]133;B\u0007";
let root: string;
let store: Store;
let terminals: Terminals;
let tab: string;
const jobs = {
  ready: async () => undefined,
  add: vi.fn(),
  stop: vi.fn(async () => FakePty.last.exit({ exitCode: 1 })),
  wasLost: vi.fn(() => false),
};
const firstCommand = vi.fn(async (_tab: TerminalTab, _asked: boolean): Promise<string | undefined> => undefined);
const events = {
  data: vi.fn(),
  reset: vi.fn(),
  exit: vi.fn(),
  state: vi.fn(),
  moved: vi.fn(),
  agent: vi.fn(),
  conversation: vi.fn(),
  interrupted: vi.fn(),
  firstCommand,
};

beforeEach(() => {
  vi.clearAllMocks();
  spawn.mockImplementation((_file, _args, { cols, rows }) => new FakePty(cols, rows));
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(join(root, "data"), () => undefined);
  store.state.projects.push({
    id: "p",
    name: "p",
    path: root,
    env: "win",
    color: "#000000",
    provider: "claude",
    accounts: {},
    commands: [],
    allowedSites: [],
  });
  tab = openTerminalTab(store, "p", "cmd", "cmd").id;
  terminals = new Terminals(store, { scripts: root, run: join(root, "run") }, jobs as unknown as Jobs, events);
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

const shown = () =>
  events.data.mock.calls
    .filter(([id]) => id === tab)
    .map(([, data]) => data)
    .join("");

describe("Terminals", () => {
  it("starts a shell once and gives a second window all the output", async () => {
    expect(await terminals.attach(tab, SIZE)).toEqual({ data: "", end: 0, running: true, replay: false });
    FakePty.last.print("hello ");
    FakePty.last.print("world");
    expect(await terminals.attach(tab, SIZE)).toEqual({ data: "hello world", end: 11, running: true, replay: true });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(events.data).toHaveBeenCalledWith(tab, "hello world", 0);
  });

  it("puts the process of the shell under control and passes the mark of the tab", async () => {
    await terminals.attach(tab, SIZE);
    expect(jobs.add).toHaveBeenCalledWith(tab, 1);
    const { env } = spawn.mock.calls[0][2];
    expect(env.ADE_TAB).toBe(tab);
    expect(env.WSLENV).toMatch(/ADE_TAB:ADE_RUN_DIR\/p/);
    expect(env.ADE_RUN_DIR).toBe(join(root, "run", tab, "win"));
  });

  it("keeps what is typed before the shell is there, and gives it to the agent after its command", async () => {
    const started = terminals.attach(tab, SIZE);
    terminals.write(tab, "di");
    terminals.write(tab, "r\r");
    await started;
    expect(FakePty.last.write.mock.calls).toEqual([["dir\r"]]);

    await terminals.close(tab);
    firstCommand.mockResolvedValueOnce("claude");
    terminals.runFirstCommand(tab);
    const again = terminals.attach(tab, SIZE);
    terminals.write(tab, "hello");
    await again;
    // The shell itself is still starting, and asks where the cursor is.
    terminals.write(tab, " there");
    terminals.write(tab, "\u001b[1;1R");
    expect(FakePty.last.write.mock.calls).toEqual([["\u001b[1;1R"]]);
    FakePty.last.write.mockClear();
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(FakePty.last.write.mock.calls).toEqual([["claude\r"], ["hello there"]]));
  });

  it("gives an answer to the shell that asks something before its first prompt", async () => {
    firstCommand.mockResolvedValueOnce("claude");
    terminals.runFirstCommand(tab);
    await terminals.attach(tab, SIZE);
    FakePty.last.print("Welcome\r\n\u001b]0;ssh\u0007Password: \u001b[?25h");
    for (const key of ["o", "k", "\r"]) terminals.write(tab, key);
    expect(FakePty.last.write.mock.calls).toEqual([["o"], ["k"], ["\r"]]);
    await terminals.close(tab);
  });

  it("pauses a program that prints faster than the window shows", async () => {
    await terminals.attach(tab, SIZE);
    const pty = FakePty.last;
    pty.resume.mockClear();
    pty.print("x".repeat(1_000_001));
    await vi.waitFor(() => expect(pty.pause).toHaveBeenCalled());
    terminals.ack(tab, 700_000);
    expect(pty.resume).not.toHaveBeenCalled();
    terminals.ack(tab, 200_000);
    expect(pty.resume).toHaveBeenCalled();
  });

  it("lets a paused program go on when a window connects again", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("x".repeat(1_000_001));
    await vi.waitFor(() => expect(FakePty.last.pause).toHaveBeenCalled());
    FakePty.last.resume.mockClear();
    await terminals.attach(tab, SIZE);
    expect(FakePty.last.resume).toHaveBeenCalled();
  });

  it("applies the size only after the shell has printed something", async () => {
    await terminals.attach(tab, SIZE);
    terminals.resize(tab, { cols: 100, rows: 30 });
    expect(FakePty.last.cols).toBe(80);
    FakePty.last.print("ready");
    expect([FakePty.last.cols, FakePty.last.rows]).toEqual([100, 30]);
  });

  it("shows a command in cmd as work until the next prompt", async () => {
    await terminals.attach(tab, SIZE);
    terminals.write(tab, "\r");
    expect(terminals.states()[tab]).toBe("idle");
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(shown()).toBe(PROMPT));
    terminals.write(tab, "ping");
    expect(terminals.states()[tab]).toBe("idle");
    terminals.write(tab, "\r");
    expect(terminals.states()[tab]).toBe("working");
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(terminals.states()[tab]).toBe("idle"));
  });

  it("shows a batch file in cmd as work although it prints prompts", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(shown()).toBe(PROMPT));
    terminals.write(tab, "a.bat\r");
    FakePty.last.print(`${PROMPT}ping one`);
    await vi.waitFor(() => expect(shown()).toContain("ping one"));
    expect(terminals.states()[tab]).toBe("working");
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(terminals.states()[tab]).toBe("idle"));
  });

  it("runs the first command at the first prompt when it is asked to", async () => {
    firstCommand.mockResolvedValueOnce("claude --resume 1");
    terminals.runFirstCommand(tab);
    await terminals.attach(tab, SIZE);
    FakePty.last.print("hello");
    await vi.waitFor(() => expect(shown()).toBe("hello"));
    expect(FakePty.last.write).not.toHaveBeenCalled();
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(FakePty.last.write).toHaveBeenCalledWith("claude --resume 1\r"));
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(shown()).toBe(`hello${PROMPT}${PROMPT}`));
    expect(FakePty.last.write).toHaveBeenCalledTimes(1);
    // The request counts for one start only.
    await terminals.restart(tab);
    expect(firstCommand.mock.calls.map(([, asked]) => asked)).toEqual([true, false]);
  });

  it("goes on with the conversation of an agent without a request", async () => {
    Object.assign(store.tab(tab), { agent: { provider: "claude", sessionId: "1" } });
    firstCommand.mockResolvedValueOnce("claude --resume 1");
    await terminals.attach(tab, SIZE);
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(FakePty.last.write).toHaveBeenCalledWith("claude --resume 1\r"));
  });

  it("only offers the first command otherwise", async () => {
    firstCommand.mockResolvedValueOnce("claude --resume 1");
    await terminals.attach(tab, SIZE);
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(FakePty.last.write).toHaveBeenCalledWith("claude --resume 1"));
    FakePty.last.print("claude --resume 1");
    await vi.waitFor(() => expect(shown()).toContain("claude"));
    expect(terminals.states()[tab]).toBe("idle");
  });

  it("takes the state of an agent from its title", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("\u001b]0;\u2802 thinking\u0007");
    await vi.waitFor(() => expect(terminals.states()[tab]).toBe("working"));
    FakePty.last.print("\u001b]0;\u2733 done\u0007");
    await vi.waitFor(() => expect(terminals.states()[tab]).toBe("idle"));
  });

  it.each([
    ["the focus leaves", "\u001b[O"],
    ["a question is answered", "yes\r"],
    ["a key is pressed at a pause", " "],
    ["an arrow is pressed", "\u001b[A"],
  ])("keeps a batch file in cmd at work when %s", async (_, input) => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(shown()).toBe(PROMPT));
    terminals.write(tab, "a.bat\r");
    FakePty.last.print(`${PROMPT}step one`);
    await vi.waitFor(() => expect(shown()).toContain("one"));
    terminals.write(tab, input);
    FakePty.last.print(`${PROMPT}step two`);
    await vi.waitFor(() => expect(shown()).toContain("two"));
    expect(terminals.states()[tab]).toBe("working");
  });

  it("does not flicker when the echo of a step comes after its prompt", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print(`${title("cmd")}${PROMPT}`);
    await vi.waitFor(() => expect(shown()).toContain(PROMPT));
    terminals.write(tab, "a.bat\r");
    FakePty.last.print(`${title("cmd - a.bat")}${PROMPT}`);
    await vi.waitFor(() => expect(shown()).toContain("a.bat"));
    expect(terminals.states()[tab]).toBe("working");
    await new Promise((done) => setTimeout(done, 200));
    FakePty.last.print("ping one");
    await vi.waitFor(() => expect(shown()).toContain("ping one"));
    await new Promise((done) => setTimeout(done, 150));
    expect(terminals.states()[tab]).toBe("working");
    // A cmd started inside of cmd prints the same and then waits.
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(terminals.states()[tab]).toBe("idle"));
  });

  it("does not take a program in the background for a step of a batch file", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(shown()).toBe(PROMPT));
    terminals.write(tab, "start /b node server.js\r");
    FakePty.last.print(`${title("cmd - start /b node server.js")}${title("cmd")}${PROMPT}listening on 3000`);
    await vi.waitFor(() => expect(shown()).toContain("listening"));
    expect(terminals.states()[tab]).toBe("idle");
  });

  it("does not take a line typed ahead for a running command", async () => {
    await terminals.attach(tab, SIZE);
    terminals.write(tab, "next");
    FakePty.last.print(`${PROMPT}next`);
    await vi.waitFor(() => expect(shown()).toContain("next"));
    expect(terminals.states()[tab]).toBe("idle");
  });

  it("does not start a tab again that was closed during its restart", async () => {
    await terminals.attach(tab, SIZE);
    const restart = terminals.restart(tab);
    removeTab(store, tab);
    await Promise.all([restart, terminals.close(tab)]);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(terminals.states()).toEqual({});
  });

  it("starts where the shell was the last time, and in the project if that folder is gone", async () => {
    const last = mkdtempSync(join(root, "last-"));
    await terminals.attach(tab, SIZE);
    expect(spawn.mock.lastCall?.[2]).toMatchObject({ cwd: root });
    // A program on another computer names a folder of that computer.
    FakePty.last.print(`\u001b]9;9;/home/me\u0007\u001b]9;9;${last}\u0007${PROMPT}\u001b]9;9;/home/me\u0007`);
    FakePty.last.print(`\u001b]9;9;${last}\u0007${PROMPT}`);
    await vi.waitFor(() => expect(store.tab(tab)).toMatchObject({ cwd: last }));
    expect(events.moved.mock.calls).toEqual([[tab]]);
    await terminals.restart(tab);
    expect(spawn.mock.lastCall?.[2]).toMatchObject({ cwd: last });
    rmSync(last, { recursive: true });
    await terminals.restart(tab);
    expect(spawn.mock.lastCall?.[2]).toMatchObject({ cwd: root });
  });

  it("tells when an agent runs and when it has ended", async () => {
    const [work, rest] = ["\u2802", "\u2733"].map((sign) => `\u001b]0;${sign} x\u0007`);
    await terminals.attach(tab, SIZE);
    const print = async (data: string) => {
      FakePty.last.print(data);
      await vi.waitFor(() => expect(shown().endsWith(data)).toBe(true));
    };
    await print(PROMPT);
    expect(events.agent).not.toHaveBeenCalled();
    await print(rest);
    await print(`${work}1`);
    await print(`${work}2`);
    expect(events.agent.mock.calls).toEqual([
      [tab, true],
      [tab, true],
    ]);
    await print(PROMPT);
    await print(PROMPT);
    expect(events.agent).toHaveBeenCalledTimes(3);
    expect(events.agent).toHaveBeenLastCalledWith(tab, false);
  });

  it.each([
    [0, [true, false], 0],
    // The system behind the shell has failed, so the agent was interrupted.
    [1, [true], 1],
  ])("sees the end of an agent in the end of its shell with code %i", async (exitCode, told, interrupted) => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("\u001b]0;\u2733 x\u0007");
    await vi.waitFor(() => expect(events.agent).toHaveBeenCalledWith(tab, true));
    FakePty.last.exit({ exitCode });
    await vi.waitFor(() => expect(events.agent.mock.calls.map(([, runs]) => runs)).toEqual(told));
    expect(events.interrupted).toHaveBeenCalledTimes(interrupted);
  });

  it("takes an agent for interrupted if the helper with the processes has failed, whatever code the shell has", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("\u001b]0;\u2733 x\u0007");
    await vi.waitFor(() => expect(events.agent).toHaveBeenCalledWith(tab, true));
    FakePty.last.exit({ exitCode: 0 });
    // The news about the helper comes later than the end of the shell.
    jobs.wasLost.mockReturnValueOnce(true);
    await vi.waitFor(() => expect(events.interrupted).toHaveBeenCalledWith(tab));
    expect(events.agent).toHaveBeenCalledTimes(1);
  });

  it("sees the end of an agent that has failed before it could say anything", async () => {
    Object.assign(store.tab(tab), { running: { sessionId: "1", cwd: root } });
    firstCommand.mockResolvedValueOnce("claude --resume 1");
    await terminals.attach(tab, SIZE);
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(FakePty.last.write).toHaveBeenCalledWith("claude --resume 1\r"));
    // Somebody has to look after it also in a shell that will not show another prompt.
    expect(events.agent.mock.calls).toEqual([[tab, true]]);
    FakePty.last.print(PROMPT);
    await vi.waitFor(() =>
      expect(events.agent.mock.calls).toEqual([
        [tab, true],
        [tab, false],
      ]),
    );
  });

  it("starts at the last prompt if the conversation of the tab cannot go on", async () => {
    const last = mkdtempSync(join(root, "last-"));
    Object.assign(store.tab(tab), { cwd: last, running: { sessionId: "1", cwd: tmpdir() } });
    firstCommand.mockImplementationOnce(async () => {
      Object.assign(store.tab(tab), { running: undefined });
      return undefined;
    });
    await terminals.attach(tab, SIZE);
    expect(spawn.mock.lastCall?.[2]).toMatchObject({ cwd: last });
  });

  it("knows after a restart that the window was lost meanwhile", async () => {
    await terminals.attach(tab, SIZE);
    const restart = terminals.restart(tab);
    terminals.windowLost();
    await restart;
    FakePty.last.print("x".repeat(1_100_000));
    await vi.waitFor(() => expect(shown().length).toBeGreaterThan(1_000_000));
    expect(FakePty.last.pause).not.toHaveBeenCalled();
  });

  it("does not take the end of the app for the end of an agent", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("\u001b]0;\u2733 x\u0007");
    await vi.waitFor(() => expect(events.agent).toHaveBeenCalledWith(tab, true));
    jobs.stop.mockImplementationOnce(async () => {
      FakePty.last.print(PROMPT);
      FakePty.last.exit({ exitCode: 1 });
    });
    await terminals.stopAll();
    expect(events.agent).toHaveBeenCalledTimes(1);
    expect(events.interrupted).toHaveBeenCalledTimes(1);
  });

  it("does not hold a program up when the window is lost", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("x".repeat(1_100_000));
    await vi.waitFor(() => expect(FakePty.last.pause).toHaveBeenCalledTimes(1));
    FakePty.last.resume.mockClear();
    terminals.windowLost();
    expect(FakePty.last.resume).toHaveBeenCalled();
    FakePty.last.print("y".repeat(1_100_000));
    await vi.waitFor(() => expect(events.data).toHaveBeenCalledTimes(2));
    expect(FakePty.last.pause).toHaveBeenCalledTimes(1);
    expect((await terminals.attach(tab, SIZE)).data).toContain("y");
    FakePty.last.print("z".repeat(1_100_000));
    await vi.waitFor(() => expect(FakePty.last.pause).toHaveBeenCalledTimes(2));
  });

  it("starts one shell for two restarts at once", async () => {
    await terminals.attach(tab, SIZE);
    await Promise.all([terminals.restart(tab), terminals.restart(tab)]);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(events.reset).toHaveBeenCalledTimes(1);
    expect(terminals.states()[tab]).toBe("idle");
  });

  it.each([
    [0, "exited"],
    [3, "error"],
  ])("shows the end of a shell with code %i as %s", async (exitCode, state) => {
    await terminals.attach(tab, SIZE);
    FakePty.last.exit({ exitCode });
    expect(terminals.states()[tab]).toBe(state);
    expect(events.exit).toHaveBeenCalledWith(tab, exitCode);
  });

  it("shows the end of a shell while a program it has started still runs", async () => {
    await terminals.attach(tab, SIZE);
    const { _agent: agent, exit } = FakePty.last;
    agent._$onProcessExit(0);
    await vi.waitFor(() => expect(events.exit).toHaveBeenCalledWith(tab, 0));
    expect(terminals.states()[tab]).toBe("exited");
    expect(await terminals.attach(tab, SIZE)).toMatchObject({ running: false });
    FakePty.last.print("from the background");
    await vi.waitFor(() => expect(shown()).toBe("from the background"));
    expect(agent._conoutSocketWorker.dispose).not.toHaveBeenCalled();
    exit({ exitCode: 0 });
    expect(events.exit).toHaveBeenCalledTimes(1);
    expect(agent._conoutSocketWorker.dispose).toHaveBeenCalled();
  });

  it("starts no shell any more once the app ends", async () => {
    await terminals.attach(tab, SIZE);
    await terminals.stopAll();
    await terminals.close(tab);
    await expect(terminals.attach(tab, SIZE)).rejects.toThrow("is closing");
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("takes no input after the end of the shell", async () => {
    await terminals.attach(tab, SIZE);
    const { exit, write } = FakePty.last;
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(shown()).toBe(PROMPT));
    exit({ exitCode: 1 });
    terminals.write(tab, "\r");
    expect(terminals.states()[tab]).toBe("error");
    expect(write).not.toHaveBeenCalled();
  });

  it("ends the processes of a tab whose shell has already ended", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.exit({ exitCode: 0 });
    await terminals.close(tab);
    expect(jobs.stop).toHaveBeenCalledWith(tab);
    expect(terminals.states()).toEqual({});
  });

  it("restarts with a clean output", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("old");
    const first = FakePty.last;
    await terminals.restart(tab);
    expect(FakePty.last).not.toBe(first);
    expect(jobs.stop).toHaveBeenCalledTimes(1);
    expect(events.reset).toHaveBeenCalledWith(tab);
    FakePty.last.print("new");
    expect(await terminals.attach(tab, SIZE)).toMatchObject({ data: "new", end: 3, running: true });
  });

  it("reports the end when a start fails, so the user can try again", async () => {
    store.project("p").path = join(root, "gone");
    const reply = await terminals.attach(tab, SIZE);
    expect(reply).toMatchObject({ running: false });
    expect(reply.data).toContain("Folder not found");
    events.exit.mockClear();
    await terminals.restart(tab);
    expect(events.exit).toHaveBeenCalledWith(tab, 1);
    expect(terminals.states()[tab]).toBe("error");
    store.project("p").path = root;
    await terminals.restart(tab);
    expect(terminals.states()[tab]).toBe("idle");
  });
});
