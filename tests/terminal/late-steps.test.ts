import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TabProcesses as Jobs } from "../../src/main/env/host";
import { openTerminalTab } from "../../src/main/ipc/tabs";
import { Store } from "../../src/main/store";
import { Terminals } from "../../src/main/terminal/terminals";
import { FakePty } from "./fake-pty";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node-pty", () => ({ spawn }));

const title = (text: string) => `\u001b]0;${text}\u0007`;
const PROMPT = "\u001b]133;D\u0007\u001b]133;A\u0007C:\\>\u001b]133;B\u0007";
let root: string;
let store: Store;
let terminals: Terminals;
let tab: string;
let shown: string;
const state = vi.fn();

beforeEach(async () => {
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
  shown = "";
  const jobs = { ready: async () => undefined, add: vi.fn(), stop: vi.fn(), wasLost: () => false };
  terminals = new Terminals(store, { scripts: root, run: join(root, "run") }, jobs as unknown as Jobs, {
    data: (_id, data) => {
      shown += data;
    },
    reset: vi.fn(),
    exit: vi.fn(),
    state,
    moved: vi.fn(),
    agent: vi.fn(),
    conversation: vi.fn(),
    interrupted: vi.fn(),
    firstCommand: async () => undefined,
  });
  await terminals.attach(tab, { cols: 80, rows: 24 });
  FakePty.last.print(`${title("cmd")}${PROMPT}`);
  await vi.waitFor(() => expect(shown).toContain(PROMPT));
  terminals.write(tab, "a.bat\r");
  // The prompt before a step, which the busy computer has not shown yet.
  FakePty.last.print(`${title("cmd - a.bat")}${PROMPT}`);
  await vi.waitFor(() => expect(terminals.states()[tab]).toBe("idle"));
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

describe("Terminals on a busy computer", () => {
  it("shows a batch file in cmd as work again when the echo of a step comes late", async () => {
    FakePty.last.print("ping one");
    await vi.waitFor(() => expect(terminals.states()[tab]).toBe("working"));
  });

  it("notices a command or an agent that begins and ends within one portion of the output", async () => {
    const statesAfter = async (output: string) => {
      state.mockClear();
      FakePty.last.print(output);
      await vi.waitFor(() => expect(shown.endsWith(output)).toBe(true));
      return state.mock.calls.map(([, name, acted]) => [name, acted]);
    };
    terminals.write(tab, "\u0003");
    expect(await statesAfter(`${title("cmd")}${PROMPT}`)).toEqual([]);
    const start = "\u001b]133;C\u0007";
    expect(await statesAfter(`${start}logged in\r\n${PROMPT}`)).toEqual([
      ["working", false],
      ["idle", false],
    ]);
    expect(await statesAfter(`${title("\u2802 thinks")}answer${title("\u2733 rests")}`)).toEqual([
      ["working", true],
      ["idle", true],
    ]);
  });

  it("does not take what the user types into a cmd inside of cmd for a step", async () => {
    terminals.write(tab, "d");
    FakePty.last.print("dir");
    await vi.waitFor(() => expect(shown).toContain("dir"));
    expect(terminals.states()[tab]).toBe("idle");
  });
});
