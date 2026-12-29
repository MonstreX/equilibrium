import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandOf, openCommand, restCommands, runCommand } from "../../src/main/ipc/commands";
import { removePane, removeWholeTab, resizePanes, setActivePane, splitPane, takePane } from "../../src/main/ipc/panes";
import { addProject, updateProject } from "../../src/main/ipc/projects";
import { openTerminalTab } from "../../src/main/ipc/tabs";
import { Store } from "../../src/main/store";
import { dividers, isInBar, paneIds, panePlaces, withoutPane, withPane, withShare } from "../../src/shared/panes";
import type { PaneLayout, TabState, TerminalTab } from "../../src/shared/types";

const TWO: PaneLayout = { side: "right", share: 0.25, first: "a", second: "b" };
const THREE = withPane(TWO, "b", "down", "c");

describe("the layout of panes", () => {
  it("gives a new pane a half of the place of the old one", () => {
    expect(paneIds(THREE)).toEqual(["a", "b", "c"]);
    expect(panePlaces(THREE)).toEqual({
      a: { left: 0, top: 0, width: 25, height: 100 },
      b: { left: 25, top: 0, width: 75, height: 50 },
      c: { left: 25, top: 50, width: 75, height: 50 },
    });
  });

  it("gives the place of a pane that goes to its neighbour", () => {
    expect(withoutPane(THREE, "b")).toEqual({ ...TWO, second: "c" });
    expect(withoutPane(TWO, "a")).toBe("b");
    expect(withoutPane("a", "a")).toBeNull();
    expect(withoutPane(TWO, "x")).toEqual(TWO);
  });

  it("changes the size of one split and leaves no part without room", () => {
    const [outer, inner] = dividers(THREE);
    expect([outer.path, inner.path]).toEqual([[], ["second"]]);
    expect(inner.place).toEqual({ left: 25, top: 0, width: 75, height: 100 });
    expect(dividers(withShare(THREE, inner.path, 0.7)).map(({ share }) => share)).toEqual([0.25, 0.7]);
    expect(dividers(withShare(THREE, [], 0)).map(({ share }) => share)).toEqual([0.1, 0.5]);
    expect(dividers(withShare(THREE, [], 5))[0].share).toBe(0.9);
    expect(withShare(THREE, ["first", "second"], 0.7)).toEqual(THREE);
  });
});

let root: string;
let store: Store;
let projectId: string;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(join(root, "data"), () => undefined);
  projectId = (await addProject(store, { env: "win", path: root })).id;
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

const open = () => openTerminalTab(store, projectId, "powershell", "PowerShell") as TerminalTab;
const split = (tab: { id: string }, side: "right" | "down" = "right") =>
  splitPane(store, tab.id, side, "PowerShell") as TerminalTab;
const bar = () => store.state.tabs.filter(isInBar).map(({ id }) => id);

describe("the panes of a tab", () => {
  it("are shells of the same kind, folder and account and take the attention", () => {
    const tab = open();
    store.update(() => Object.assign(tab, { cwd: "C:\\deep", accountId: "acc" }));
    const pane = split(tab);
    expect(pane).toMatchObject({ shell: "powershell", cwd: "C:\\deep", accountId: "acc", paneOf: tab.id });
    expect(tab).toMatchObject({ activePane: pane.id });
    expect(paneIds(tab.panes ?? "")).toEqual([tab.id, pane.id]);
    expect(bar()).toEqual([tab.id]);
  });

  it("begin in the folder of the project if the shell has not told its own", () => {
    expect(split(open()).cwd).toBe(store.project(projectId).path);
  });

  it("can be split again, and all belong to the tab of the bar", () => {
    const tab = open();
    const third = split(split(tab), "down");
    expect(third.paneOf).toBe(tab.id);
    setActivePane(store, tab.id);
    expect(tab.activePane).toBe(tab.id);
    resizePanes(store, third.id, ["second"], 0.3);
    expect(dividers(tab.panes ?? "").map(({ share }) => share)).toEqual([0.5, 0.3]);
  });

  it("go one by one, and the neighbour gets the attention", () => {
    const tab = open();
    const second = split(tab);
    const third = split(second);
    removePane(store, third.id);
    expect(tab.activePane).toBe(second.id);
    removePane(store, second.id);
    expect(store.state.tabs).toEqual([tab]);
    expect(tab).not.toHaveProperty("panes");
    expect(tab).not.toHaveProperty("activePane");
    removePane(store, tab.id);
    expect(store.state.tabs).toEqual([]);
  });

  it("go on without the first one, in the same place of the bar and with the name of the user", () => {
    const [before, tab, after] = [open(), open(), open()];
    store.update((state) => {
      Object.assign(tab, { title: "Сервер", renamed: true });
      state.activeTabs[projectId] = tab.id;
    });
    const second = split(tab);
    const third = split(second);
    removePane(store, tab.id);
    expect(bar()).toEqual([before.id, second.id, after.id]);
    expect(store.state.activeTabs[projectId]).toBe(second.id);
    expect(second).toMatchObject({ title: "Сервер", renamed: true, activePane: third.id });
    expect(second).not.toHaveProperty("paneOf");
    expect(third.paneOf).toBe(second.id);
  });

  it("can leave for a tab of their own", () => {
    const tab = open();
    const pane = split(tab);
    takePane(store, pane.id);
    expect(bar()).toEqual([tab.id, pane.id]);
    expect(pane).not.toHaveProperty("paneOf");
  });

  it("go together with their tab", () => {
    const [tab, other] = [open(), open()];
    const pane = split(tab);
    expect(() => removeWholeTab(store, pane.id)).toThrow("a pane");
    expect(removeWholeTab(store, tab.id).map(({ id }) => id)).toEqual([tab.id, pane.id]);
    expect(store.state.tabs).toEqual([other]);
  });
});

describe("the commands of a project", () => {
  const command = { id: "dev", name: "Сервер", command: "npm run dev", shell: "powershell" };
  const states: Record<string, TabState> = {};
  const terminals = {
    runFirstCommand: vi.fn(),
    restart: vi.fn(async () => undefined),
    states: () => states,
  };
  beforeEach(() => {
    vi.clearAllMocks();
    updateProject(store, projectId, { commands: [command] });
  });

  it("have one tab each and are not started twice", async () => {
    const tab = await openCommand(store, terminals, projectId, "dev");
    expect(tab).toMatchObject({ title: "Сервер", commandId: "dev", shell: "powershell" });
    expect(terminals.runFirstCommand).toHaveBeenCalledWith(tab.id);
    states[tab.id] = "working";
    expect(await openCommand(store, terminals, projectId, "dev")).toBe(tab);
    expect(terminals.restart).not.toHaveBeenCalled();
    states[tab.id] = "idle";
    await openCommand(store, terminals, projectId, "dev");
    expect(terminals.restart).toHaveBeenCalledWith(tab.id);
    expect(store.state.tabs).toHaveLength(1);
  });

  it("do not keep a conversation for themselves after a restart of the app", async () => {
    const tab = (await openCommand(store, terminals, projectId, "dev")) as TerminalTab;
    const other = open();
    const running = { sessionId: "11111111-2222-4333-8444-555555555555", cwd: root };
    Object.assign(tab, { running, context: 40 });
    Object.assign(other, { running });
    restCommands(store);
    expect(tab).not.toHaveProperty("running");
    expect(tab).not.toHaveProperty("context");
    expect(other.running).toEqual(running);
  });

  it("start in the shell they have now", async () => {
    const tab = await openCommand(store, terminals, projectId, "dev");
    updateProject(store, projectId, { commands: [{ ...command, shell: "cmd" }] });
    await runCommand(store, terminals, tab.id);
    expect(tab).toMatchObject({ shell: "cmd" });
  });

  it("cannot be started after they have been removed", async () => {
    const tab = await openCommand(store, terminals, projectId, "dev");
    updateProject(store, projectId, { commands: [] });
    expect(commandOf(store, tab)).toBeUndefined();
    await expect(runCommand(store, terminals, tab.id)).rejects.toThrow("was removed");
    await expect(openCommand(store, terminals, projectId, "dev")).rejects.toThrow("not found");
  });
});
