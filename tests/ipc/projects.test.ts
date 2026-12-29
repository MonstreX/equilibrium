import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { placeProjects } from "../../src/main/ipc/groups";
import { addProject, findIcon, listEnvDirs, updateProject } from "../../src/main/ipc/projects";
import { freeTitle, openTerminalTab, removeProject, removeTab, setActiveTab } from "../../src/main/ipc/tabs";
import { Store } from "../../src/main/store";
import { moveTo } from "../../src/renderer/order";

let root: string;
let store: Store;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(join(root, "data"), () => undefined);
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

const folder = (name: string) => {
  mkdirSync(join(root, name));
  return join(root, name);
};
const add = (name: string) => addProject(store, { env: "win", path: folder(name) });

describe("projects", () => {
  it("adds a folder once, whatever the letter case and the slash at the end", async () => {
    const first = await add("App");
    const again = await addProject(store, { env: "win", path: `${first.path.toUpperCase()}\\` });
    expect(again.id).toBe(first.id);
    expect(store.state.projects).toHaveLength(1);
    expect(first).toMatchObject({ name: "App", env: "win", provider: "claude" });
  });

  it("adds a folder once, however its path is written", async () => {
    const { path } = await add("dots");
    await addProject(store, { env: "win", path: `${path}\\.\\..\\dots` });
    expect(store.state.projects.map((project) => project.name)).toEqual(["dots"]);
  });

  it("adds a folder once when two calls come together", async () => {
    const path = folder("twice");
    const [a, b] = await Promise.all([1, 2].map(() => addProject(store, { env: "win", path })));
    expect(a.id).toBe(b.id);
    expect(store.state.projects).toHaveLength(1);
  });

  it("refuses a folder that does not exist", async () => {
    await expect(addProject(store, { env: "win", path: join(root, "none") })).rejects.toThrow("Folder not found");
  });

  it("takes an icon from the project, but not a huge one", async () => {
    const path = folder("icons");
    expect(await findIcon(path)).toBeUndefined();
    writeFileSync(join(path, "favicon.svg"), Buffer.alloc(256 * 1024 + 1));
    writeFileSync(join(path, "logo.png"), "png");
    expect(await findIcon(path)).toBe(`data:image/png;base64,${Buffer.from("png").toString("base64")}`);
  });

  it("removes the icon with an empty string", async () => {
    const { id } = await add("a");
    updateProject(store, id, { icon: "data:image/png;base64,AA==" });
    expect(store.project(id).icon).toBeDefined();
    updateProject(store, id, { icon: "", name: "b" });
    expect(store.project(id)).not.toHaveProperty("icon");
    expect(store.project(id).name).toBe("b");
  });

  it("changes the order", async () => {
    const ids = [(await add("a")).id, (await add("b")).id, (await add("c")).id];
    expect(moveTo(ids, ids[0], ids[2])).toEqual([ids[1], ids[2], ids[0]]);
    expect(moveTo(ids, ids[2], ids[0])).toEqual([ids[2], ids[0], ids[1]]);
    placeProjects(store, null, moveTo(ids, ids[2], ids[0]));
    expect(store.state.projects.map((project) => project.name)).toEqual(["c", "a", "b"]);
  });

  it("lists only folders", async () => {
    folder("b");
    folder("a");
    writeFileSync(join(root, "file"), "");
    expect(await listEnvDirs("win", root)).toEqual({ path: root, dirs: ["a", "b", "data"] });
    await expect(listEnvDirs("win", join(root, "none"))).rejects.toThrow("Could not open the folder");
  });
});

describe("tabs", () => {
  it("gives free names", async () => {
    const { id } = await add("a");
    const titles = [1, 2, 3].map(() => openTerminalTab(store, id, "cmd", "cmd").title);
    expect(titles).toEqual(["cmd", "cmd 2", "cmd 3"]);
    expect(freeTitle([], "cmd")).toBe("cmd");
  });

  it("activates the neighbour of a closed tab", async () => {
    const { id } = await add("a");
    const [first, second, third] = [1, 2, 3].map(() => openTerminalTab(store, id, "cmd", "cmd"));
    setActiveTab(store, id, second.id);
    removeTab(store, second.id);
    expect(store.state.activeTabs[id]).toBe(third.id);
    removeTab(store, third.id);
    expect(store.state.activeTabs[id]).toBe(first.id);
    removeTab(store, first.id);
    expect(store.state.activeTabs).toEqual({});
  });

  it("does not show a tab in another project", async () => {
    const [a, b] = [await add("a"), await add("b")];
    const tab = openTerminalTab(store, a.id, "cmd", "cmd");
    expect(() => setActiveTab(store, b.id, tab.id)).toThrow("another project");
  });

  it("removes a project with its tabs and leaves the others", async () => {
    const [a, b] = [await add("a"), await add("b")];
    openTerminalTab(store, a.id, "cmd", "cmd");
    const kept = openTerminalTab(store, b.id, "cmd", "cmd");
    removeProject(store, b.id === store.state.activeProjectId ? a.id : b.id);
    expect(store.state.tabs).toEqual([kept]);
    expect(store.state.activeProjectId).toBe(b.id);
    removeProject(store, b.id);
    expect(store.state.activeProjectId).toBeNull();
  });
});

describe("Store", () => {
  it("does not take a file it cannot read for a broken one", () => {
    mkdirSync(join(root, "locked", "state.json"), { recursive: true });
    expect(() => new Store(join(root, "locked"), () => undefined)).toThrow("EISDIR");
    expect(readdirSync(join(root, "locked"))).toEqual(["state.json"]);
  });

  it("saves later when another program holds the file", async () => {
    vi.useFakeTimers();
    const failed = vi.fn();
    store = new Store(join(root, "data"), () => undefined, failed);
    try {
      const file = join(root, "data", "state.json");
      // A folder in place of the file makes the save fail in the same way.
      mkdirSync(file);
      store.update((state) => {
        state.settings.lineHeight = 1.5;
      });
      vi.advanceTimersByTime(1400);
      expect(failed).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      expect(failed).toHaveBeenCalledTimes(1);
      rmSync(file, { recursive: true });
      vi.advanceTimersByTime(1000);
      expect(JSON.parse(readFileSync(file, "utf8")).settings.lineHeight).toBe(1.5);
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores the state and adds settings that are new", async () => {
    await add("a");
    store.flush();
    const file = join(root, "data", "state.json");
    const saved = JSON.parse(readFileSync(file, "utf8"));
    delete saved.settings.lineHeight;
    delete saved.window;
    writeFileSync(file, JSON.stringify(saved));
    const { state } = new Store(join(root, "data"), () => undefined);
    expect(state.projects.map((project) => project.name)).toEqual(["a"]);
    expect(state.settings.lineHeight).toBe(1.2);
    expect(state.window.width).toBeGreaterThan(0);
  });

  it("keeps an unreadable file as a copy", () => {
    const dir = join(root, "broken");
    mkdirSync(dir);
    writeFileSync(join(dir, "state.json"), "{ broken");
    expect(new Store(dir, () => undefined).state.projects).toEqual([]);
    const copy = readdirSync(dir).find((name) => name.includes(".broken-"));
    expect(readFileSync(join(dir, copy ?? ""), "utf8")).toBe("{ broken");
  });
});
