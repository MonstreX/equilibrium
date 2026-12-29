import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TabProcesses as Jobs } from "../../src/main/env/host";
import { openTerminalTab } from "../../src/main/ipc/tabs";
import { Store } from "../../src/main/store";
import { asksSomething } from "../../src/main/terminal/output";
import { Terminals } from "../../src/main/terminal/terminals";
import { FakePty } from "./fake-pty";

vi.mock("node-pty", () => ({
  spawn: (_file: string, _args: string, size: { cols: number; rows: number }) => new FakePty(size.cols, size.rows),
}));

vi.mock("../../src/main/terminal/shells", async (original) => ({
  ...(await original<typeof import("../../src/main/terminal/shells")>()),
  launchShell: async () => ({ file: "shell", args: [], cwd: root }),
}));

const SIZE = { cols: 80, rows: 24 };
const PROMPT = "\u001b]133;A\u0007C:\\>\u001b]133;B\u0007";
const COMMAND = "claude --resume s";
let root: string;
let store: Store;
let terminals: Terminals;
let tab: string;
const agent = vi.fn();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-early-"));
  store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  tab = openTerminalTab(store, "p", "cmd", "cmd").id;
  agent.mockClear();
  const nothing = () => undefined;
  const events = {
    data: nothing,
    reset: nothing,
    exit: nothing,
    state: nothing,
    moved: nothing,
    agent,
    conversation: nothing,
  };
  const jobs = {
    ready: async () => undefined,
    add: nothing,
    stop: async () => FakePty.last.exit({ exitCode: 1 }),
    wasLost: () => false,
  };
  terminals = new Terminals(store, { scripts: root, run: root }, jobs as unknown as Jobs, {
    ...events,
    interrupted: nothing,
    firstCommand: async () => COMMAND,
  });
  terminals.runFirstCommand(tab);
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

const written = () => FakePty.last.write.mock.calls.map(([data]) => data);

it("says in the terminal why a shell could not be started, and starts it at the next try", async () => {
  FakePty.problem = new Error("Cannot create process, error code: 267");
  try {
    await terminals.attach(tab, SIZE);
    const { data, running } = await terminals.attach(tab, SIZE);
    expect(data).toContain("Cannot create process, error code: 267");
    expect(running).toBe(false);
    expect(terminals.states()[tab]).toBe("error");
  } finally {
    FakePty.problem = undefined;
  }
  await terminals.restart(tab);
  expect((await terminals.attach(tab, SIZE)).running).toBe(true);
});

describe("lines entered before the first prompt", () => {
  it("wait for the command of the agent, also if they were begun before the shell was there", async () => {
    const started = terminals.attach(tab, SIZE);
    terminals.write(tab, "fix the bug");
    await started;
    FakePty.last.print("Loading the profile took 800 ms.\r\n");
    terminals.write(tab, "\r");
    terminals.write(tab, "line one\rline two");
    expect(written()).toEqual([]);
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(written()).toEqual([`${COMMAND}\r`, "fix the bug\rline one\rline two"]));
  });

  it("do not keep Ctrl+C from a shell that is still starting", async () => {
    await terminals.attach(tab, SIZE);
    terminals.write(tab, "\u0003");
    expect(written()).toEqual(["\u0003"]);
  });

  it("are taken back by Ctrl+C and do not get into the shell with it", async () => {
    await terminals.attach(tab, SIZE);
    terminals.write(tab, "fix the bug\r");
    terminals.write(tab, "\u0003");
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(written()).toEqual(["\u0003", `${COMMAND}\r`]));
  });

  it("wait while a line that is no question is not finished", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("Loading the profile... 40%");
    terminals.write(tab, "fix the bug");
    terminals.write(tab, "\r");
    expect(written()).toEqual([]);
    FakePty.last.print(`\r\n${PROMPT}`);
    await vi.waitFor(() => expect(written()).toEqual([`${COMMAND}\r`, "fix the bug\r"]));
  });
});

describe("a command that cmd is given", () => {
  it("works until the next prompt, although cmd does not mark its start", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print(PROMPT);
    await vi.waitFor(() => expect(written()).toEqual([`${COMMAND}\r`]));
    expect(terminals.states()[tab]).toBe("working");
    // The echo begins with a movement of the cursor.
    FakePty.last.print(`\u001b[4;5H${COMMAND}\r\nserver started\r\n`);
    await vi.waitFor(() => expect(terminals.states()[tab]).toBe("working"));
    FakePty.last.print(`\r\n${PROMPT}`);
    await vi.waitFor(() => expect(terminals.states()[tab]).toBe("idle"));
  });
});

describe("a shell that does not mark its prompts", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
  afterEach(() => vi.useRealTimers());

  it("gets the command after some time", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("welcome\r\n");
    vi.advanceTimersByTime(5000);
    expect(written()).toEqual([`${COMMAND}\r`]);
    expect(agent.mock.calls).toEqual([[tab, true]]);
  });

  it("gets nothing if its tab has been closed meanwhile", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("welcome\r\n");
    await terminals.close(tab);
    vi.advanceTimersByTime(5000);
    expect(written()).toEqual([]);
    expect(agent).not.toHaveBeenCalled();
  });
});

describe("a question before the first prompt", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
  afterEach(() => vi.useRealTimers());

  it("gets its answer at once, but not what was typed before it", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("Hello\r\n");
    terminals.write(tab, "fix the bug\r");
    FakePty.last.print("[oh-my-zsh] Would you like to update? [Y/n] ");
    terminals.write(tab, "y");
    expect(written()).toEqual(["y"]);
    FakePty.last.print(`y\r\n${PROMPT}`);
    vi.advanceTimersByTime(100);
    expect(written()).toEqual(["y", `${COMMAND}\r`, "fix the bug\r"]);
  });

  it("is taken back by Ctrl+C together with what was typed before it", async () => {
    await terminals.attach(tab, SIZE);
    terminals.write(tab, "fix the bug\r");
    FakePty.last.print("Update? [Y/n] ");
    terminals.write(tab, "\u0003");
    FakePty.last.print(`\r\n${PROMPT}`);
    vi.advanceTimersByTime(100);
    expect(written()).toEqual(["\u0003", `${COMMAND}\r`]);
  });

  it("gets the whole answer, also when the line no longer looks like a question", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("Username: ");
    for (const key of ["b", "o", "b"]) {
      terminals.write(tab, key);
      FakePty.last.print(key);
    }
    vi.advanceTimersByTime(5000);
    terminals.write(tab, "\r");
    expect(written()).toEqual(["b", "o", "b", "\r"]);
    FakePty.last.print("\r\nLoading profile: 40%");
    terminals.write(tab, "fix the bug\r");
    expect(written()).toHaveLength(4);
  });

  it("does not get the command of the agent while the user answers", async () => {
    await terminals.attach(tab, SIZE);
    FakePty.last.print("Enter passphrase for key: ");
    vi.advanceTimersByTime(50_000);
    terminals.write(tab, "sec");
    vi.advanceTimersByTime(50_000);
    terminals.write(tab, "ret\r");
    expect(written()).toEqual(["sec", "ret\r"]);
    // A shell that never marks a prompt has to get the command at last.
    vi.advanceTimersByTime(60_000);
    expect(written()).toEqual(["sec", "ret\r", `${COMMAND}\r`]);
  });

  it("is not a shell of WSL without marks that shows its own prompt", async () => {
    const other = openTerminalTab(store, "p", "wsl:None", "wsl").id;
    terminals.runFirstCommand(other);
    await terminals.attach(other, SIZE);
    FakePty.last.print("me> ");
    terminals.write(other, "x");
    terminals.write(other, "\r");
    expect(written()).toEqual([]);
    vi.advanceTimersByTime(5000);
    expect(written()).toEqual([`${COMMAND}\r`, "x\r"]);
  });
});

describe("asksSomething", () => {
  it("tells a question from other text without a line end", () => {
    expect(asksSomething("Password: ")).toBe(true);
    expect(asksSomething("Update? [Y/n] ye")).toBe(true);
    expect(asksSomething("Loading the profile... 40%")).toBe(false);
    expect(asksSomething("Password: \r\n")).toBe(false);
  });

  it("does not take the steps of a work for a question", () => {
    for (const line of ["[1/3] Loading modules", "Loading profile: 40%", "Loading (2 of 5) modules...", "[42/100]"]) {
      expect(asksSomething(line), line).toBe(false);
    }
    for (const line of [
      "Continue connecting (yes/no/[fingerprint])? ye",
      "Stage this hunk [y,n,q,a,d,e,?]?",
      "> ",
      "Continue? (y or n) ",
      "Press any key to continue . . . ",
    ]) {
      expect(asksSomething(line), line).toBe(true);
    }
  });

  it("needs no time for a long list without an end", () => {
    const list = `[y${"/a,b|c".repeat(2000)}`;
    const start = performance.now();
    expect(asksSomething(list)).toBe(false);
    expect(asksSomething(`${list}]`)).toBe(true);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("knows a question by the text that stands in the last line", () => {
    expect(asksSomething("Enter passphrase for key: ")).toBe(true);
    expect(asksSomething("Hello\r\nPassword:\u001b[?25h\u001b]0;title\u0007")).toBe(true);
    expect(asksSomething("")).toBe(false);
    expect(asksSomething("Hello\r\n\u001b[?9001h\u001b[?1004h\u001b]0;C:\\Windows\\cmd.exe\u0007")).toBe(false);
  });
});
