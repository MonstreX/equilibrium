import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InactiveProjects, withoutResting } from "../../src/main/ipc/inactive";
import { addProject } from "../../src/main/ipc/projects";
import { openTerminalTab, removeProject } from "../../src/main/ipc/tabs";
import { Store } from "../../src/main/store";

let root: string;
let store: Store;
const stop = vi.fn(async (_tabId: string) => undefined);
const rest = vi.fn(async (_tabId: string) => undefined);
const lastLook = vi.fn(async (_tabIds: string[]) => undefined);

beforeEach(async () => {
  stop.mockReset();
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(join(root, "data"), () => undefined);
  for (const name of ["a", "b", "c"]) {
    mkdirSync(join(root, name));
    await addProject(store, { env: "win", path: join(root, name) });
  }
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

const idOf = (name: string) => store.state.projects.find((project) => project.name === name)?.id ?? "";
const open = () => store.state.projects.find(({ id }) => id === store.state.activeProjectId)?.name;
const aside = () => store.state.projects.filter(({ inactive }) => inactive).map(({ name }) => name);

it("puts a project aside before its programs end, and shows the next one that is active", async () => {
  const projects = new InactiveProjects(store, { rest, lastLook, stop });
  const tab = openTerminalTab(store, idOf("c"), "powershell", "shell");
  openTerminalTab(store, idOf("a"), "powershell", "other");
  await projects.putAside(idOf("b"));
  store.update((state) => {
    state.activeProjectId = idOf("c");
  });
  stop.mockImplementation(async () => {
    expect(aside()).toEqual(["b", "c"]);
    // Not `b`, which stands nearer.
    expect(open()).toBe("a");
    expect(() => openTerminalTab(store, idOf("c"), "powershell", "late")).toThrow("inactive");
    return undefined;
  });
  await projects.putAside(idOf("c"));
  expect(stop.mock.calls).toEqual([[tab.id]]);
  expect(store.state.tabs).toHaveLength(2);

  stop.mockReset();
  await projects.putAside(idOf("a"));
  expect(store.state.activeProjectId).toBeNull();
});

it("brings a project back only when its old programs have ended, and its tabs go on as after a new start", async () => {
  const projects = new InactiveProjects(store, { rest, lastLook, stop });
  const conversation = { sessionId: "one", cwd: root };
  const agent = openTerminalTab(store, idOf("b"), "powershell", "agent", { agent: { provider: "claude" } });
  const command = openTerminalTab(store, idOf("b"), "powershell", "command", { commandId: "x" });
  const elsewhere = openTerminalTab(store, idOf("a"), "powershell", "command", { commandId: "y" });
  Object.assign(agent, { running: conversation, agentEnded: true });
  Object.assign(command, { running: conversation });
  Object.assign(elsewhere, { running: conversation });
  const gate = new EventTarget();
  const end = new Promise<undefined>((resolve) => gate.addEventListener("end", () => resolve(undefined)));
  stop.mockReturnValue(end);
  const putting = projects.putAside(idOf("b"));
  const bringing = projects.bringBack(idOf("b"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(aside()).toEqual(["b"]);
  gate.dispatchEvent(new Event("end"));
  await Promise.all([putting, bringing]);
  expect(aside()).toEqual([]);
  expect(open()).toBe("b");
  expect(store.tab(agent.id)).toMatchObject({ running: conversation });
  expect(store.tab(agent.id)).not.toHaveProperty("agentEnded");
  // As at the start of the app: a saved command waits for the user.
  expect(store.tab(command.id)).not.toHaveProperty("running");
  expect(store.tab(elsewhere.id)).toMatchObject({ running: conversation });
});

it("brings a project back also if one of its programs could not be ended, and says so", async () => {
  const projects = new InactiveProjects(store, { rest, lastLook, stop });
  openTerminalTab(store, idOf("b"), "powershell", "shell");
  openTerminalTab(store, idOf("b"), "powershell", "slow");
  let ended = false;
  stop.mockRejectedValueOnce(new Error("It does not end."));
  stop.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    ended = true;
    return undefined;
  });
  const putting = projects.putAside(idOf("b"));
  const bringing = projects.bringBack(idOf("b")).then(() => ended);
  await expect(putting).rejects.toThrow("does not end");
  // The other one has ended by then.
  expect(await bringing).toBe(true);
  expect(aside()).toEqual([]);
});

it("does not show a project whose folder is added again before its return", async () => {
  const projects = new InactiveProjects(store, { rest, lastLook, stop });
  await projects.putAside(idOf("c"));
  const again = await addProject(store, { env: "win", path: join(root, "c") });
  expect(again.id).toBe(idOf("c"));
  expect(open()).toBe("b");
  await projects.bringBack(again.id);
  expect(open()).toBe("c");
});

it("looks for ended agents before a terminal is stopped", async () => {
  const projects = new InactiveProjects(store, { rest, lastLook, stop });
  const { id } = openTerminalTab(store, idOf("b"), "powershell", "shell");
  lastLook.mockImplementationOnce(async () => {
    // A chat, and the browser of every agent, do not wait for it.
    expect(rest).toHaveBeenLastCalledWith(id);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(stop).not.toHaveBeenCalled();
    return undefined;
  });
  await projects.putAside(idOf("b"));
  expect(lastLook).toHaveBeenLastCalledWith([id]);
  expect(stop).toHaveBeenCalledTimes(1);
});

it("tells no states of the tabs of an inactive project, whoever has sent them", async () => {
  const sent = vi.fn();
  const send = withoutResting(store, sent);
  const { id } = openTerminalTab(store, idOf("b"), "powershell", "shell");
  const change = { tabId: id, state: "attention", acted: true } as const;
  send("tabState", change);
  expect(sent.mock.calls).toEqual([["tabState", change]]);
  await new InactiveProjects(store, { rest, lastLook, stop }).putAside(idOf("b"));
  send("tabState", change);
  send("problem", { message: "heard" });
  expect(sent.mock.calls.slice(1)).toEqual([["problem", { message: "heard" }]]);
});

it("keeps a removed project's place for one that is active", async () => {
  const projects = new InactiveProjects(store, { rest, lastLook, stop });
  await projects.putAside(idOf("b"));
  await projects.bringBack(idOf("a"));
  store.update((state) => {
    state.activeProjectId = idOf("a");
  });
  removeProject(store, idOf("a"));
  expect(open()).toBe("c");
});
