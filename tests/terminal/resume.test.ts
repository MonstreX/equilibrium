import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TabProcesses as Jobs } from "../../src/main/env/host";
import { openTerminalTab } from "../../src/main/ipc/tabs";
import { Store } from "../../src/main/store";
import { Terminals } from "../../src/main/terminal/terminals";
import { FakePty } from "./fake-pty";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node-pty", () => ({ spawn }));

const SIZE = { cols: 80, rows: 24 };
const PROMPT = "\u001b]133;D\u0007\u001b]133;A\u0007C:\\>\u001b]133;B\u0007";
const COMMAND = "claude --resume 1";
let root: string;
let store: Store;
let terminals: Terminals;
let tab: string;
const state = vi.fn();
const data = vi.fn();

/** The agent of the tab is asked to go on with its conversation, as after a restart of the app. */
beforeEach(() => {
  state.mockClear();
  spawn.mockImplementation((_file, _args, { cols, rows }) => new FakePty(cols, rows));
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(join(root, "data"), () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  tab = openTerminalTab(store, "p", "cmd", "cmd").id;
  Object.assign(store.tab(tab), { agent: { provider: "claude", sessionId: "1" } });
  const ended = vi.fn(async () => FakePty.last.exit({ exitCode: 1 }));
  const jobs = { ready: async () => undefined, add: vi.fn(), stop: ended, wasLost: () => false };
  const events = {
    ...{ data, reset: vi.fn(), exit: vi.fn(), state, moved: vi.fn(), agent: vi.fn() },
    ...{ conversation: vi.fn(), interrupted: vi.fn(), firstCommand: async () => COMMAND },
  };
  terminals = new Terminals(store, { scripts: root, run: join(root, "run") }, jobs as unknown as Jobs, events);
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

const typed = async (text: string) => {
  FakePty.last.print(PROMPT);
  await vi.waitFor(() => expect(FakePty.last.write).toHaveBeenCalledWith(text));
};

it("only types the command of an agent if it shall not go on by itself", async () => {
  store.state.settings.resumeSessions = false;
  await terminals.attach(tab, SIZE);
  await typed(COMMAND);
  expect(FakePty.last.write).toHaveBeenCalledTimes(1);
});

it("leaves the command of the agent out if the user has already typed another one", async () => {
  store.state.settings.resumeSessions = false;
  const attached = terminals.attach(tab, SIZE);
  terminals.write(tab, "dir\r");
  await attached;
  await typed("dir\r");
  expect(FakePty.last.write).toHaveBeenCalledTimes(1);
});

it("lets the agent go on in any case when the user starts the terminal again", async () => {
  store.state.settings.resumeSessions = false;
  await terminals.attach(tab, SIZE);
  await typed(COMMAND);
  await terminals.restart(tab);
  await typed(`${COMMAND}\r`);
});

it("runs it for a tab the user has just opened", async () => {
  store.state.settings.resumeSessions = false;
  terminals.runFirstCommand(tab);
  await terminals.attach(tab, SIZE);
  await typed(`${COMMAND}\r`);
});

it("forgets a command that was asked for while its project was put aside", async () => {
  Object.assign(store.tab(tab), { commandId: "deploy" });
  terminals.runFirstCommand(tab);
  store.project("p").inactive = true;
  await expect(terminals.restart(tab)).rejects.toThrow("inactive");
  delete store.project("p").inactive;
  expect(await terminals.attach(tab, SIZE)).toMatchObject({ running: false });
});

it("tells the work of an agent from its start and from ordinary commands", async () => {
  const told = () => state.mock.calls.map(([, name, acted]) => `${name}${acted ? " acted" : ""}`);
  const title = (text: string) => `\u001b]0;${text}\u0007`;
  const next = async (output: string, count: number) => {
    FakePty.last.print(output);
    await vi.waitFor(() => expect(told()).toHaveLength(count));
  };
  terminals.runFirstCommand(tab);
  await terminals.attach(tab, SIZE);
  await typed(`${COMMAND}\r`);
  await vi.waitFor(() => expect(told()).toEqual(["idle", "working"]));
  // The agent is there and waits for the first message.
  await next(title("\u2733 Claude Code"), 3);
  await next(title("\u2802 thinks"), 4);
  await next(title("\u2733 Claude Code"), 5);
  expect(told().slice(2)).toEqual(["idle", "working acted", "idle acted"]);
  // It has ended, and the user runs something else in its shell.
  data.mockClear();
  FakePty.last.print(PROMPT);
  await vi.waitFor(() => expect(data).toHaveBeenCalled());
  expect(told()).toHaveLength(5);
  terminals.write(tab, "npm test\r");
  await vi.waitFor(() => expect(told()).toHaveLength(6));
  await next(PROMPT, 7);
  expect(told().slice(5)).toEqual(["working", "idle"]);
});

it("knows that an agent was only offered until it shows itself", async () => {
  store.state.settings.resumeSessions = false;
  await terminals.attach(tab, SIZE);
  await typed(COMMAND);
  expect(terminals.onlyOffers(tab)).toBe(true);
  // The user runs something else instead.
  terminals.write(tab, "\u001bnpm run dev\r");
  FakePty.last.print("ready");
  await vi.waitFor(() => expect(terminals.states()[tab]).toBe("working"));
  expect(terminals.onlyOffers(tab)).toBe(true);
  FakePty.last.print(PROMPT);
  await vi.waitFor(() => expect(terminals.states()[tab]).toBe("idle"));
  terminals.write(tab, `${COMMAND}\r`);
  FakePty.last.print("\u001b]0;\u2733 Claude Code\u0007");
  await vi.waitFor(() => expect(terminals.onlyOffers(tab)).toBe(false));
});

it("does not take the work of an agent for finished that ends with its shell", async () => {
  await terminals.attach(tab, SIZE);
  await typed(`${COMMAND}\r`);
  FakePty.last.print("\u001b]0;\u2802 thinks\u0007");
  await vi.waitFor(() => expect(terminals.states()[tab]).toBe("working"));
  await new Promise((done) => setTimeout(done, 50));
  state.mockClear();
  await terminals.restart(tab);
  expect(state.mock.calls.length).toBeGreaterThan(0);
  expect(state.mock.calls.filter(([, , acted]) => acted)).toEqual([]);
});

it.each([
  [0, "exited", false],
  [1, "error", true],
])("tells of a shell that ends with %i under a working agent: %s", async (exitCode, name, acted) => {
  await terminals.attach(tab, SIZE);
  await typed(`${COMMAND}\r`);
  FakePty.last.print("\u001b]0;\u2733 Claude Code\u0007");
  await vi.waitFor(() => expect(terminals.states()[tab]).toBe("idle"));
  FakePty.last.print("\u001b]0;\u2802 thinks\u0007");
  await vi.waitFor(() => expect(state).toHaveBeenLastCalledWith(tab, "working", true));
  FakePty.last.exit({ exitCode });
  // Nobody has finished the work, but a failure has to be told.
  await vi.waitFor(() => expect(state).toHaveBeenLastCalledWith(tab, name, acted));
});
