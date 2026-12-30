import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { host } from "../../src/main/env/host";
import { dispatch, type Handlers } from "../../src/main/ipc/dispatch";
import { addGroup } from "../../src/main/ipc/groups";
import { addProject, createProject } from "../../src/main/ipc/projects";
import { Store } from "../../src/main/store";
import { folderIn, isFolderName, usualPlace } from "../../src/shared/new-project";
import type { EnvId, Project } from "../../src/shared/types";

let root: string;
let store: Store;
const tell = vi.fn();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(join(root, "data"), () => undefined);
  tell.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  store.flush();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const create = (name: string, more: { place?: string; git?: boolean; groupId?: string } = {}) =>
  createProject(store, { env: "win", place: root, name, git: false, ...more }, tell);

describe("createProject", () => {
  it("makes the folder and shows the project", async () => {
    const project = await create("Магазин 1");
    expect(project).toMatchObject({ name: "Магазин 1", path: join(root, "Магазин 1"), env: "win" });
    expect(readdirSync(join(root, "Магазин 1"))).toEqual([]);
    expect(store.state.activeProjectId).toBe(project?.id);
    expect(store.state.newPlaces).toEqual({ win: root });
    expect(tell).not.toHaveBeenCalled();
  });

  it("puts it into the group it was made in", async () => {
    const { id } = addGroup(store, { name: "g", icon: "folder", color: "#5b8def", projectIds: [] });
    expect(await create("a", { groupId: id })).toMatchObject({ groupId: id });
  });

  it("makes a repository if the user wants one", async () => {
    await create("repo", { git: true });
    expect(existsSync(join(root, "repo", ".git", "HEAD"))).toBe(true);
    expect(tell).not.toHaveBeenCalled();
  });

  it("adds the project also without git, and says so", async () => {
    vi.stubEnv("PATH", root);
    vi.stubEnv("Path", root);
    expect(await create("plain", { git: true })).toMatchObject({ name: "plain" });
    expect(readdirSync(join(root, "plain"))).toEqual([]);
    expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("is not a git repository"));
  });

  it("changes nothing if the folder is there already", async () => {
    mkdirSync(join(root, "old"));
    writeFileSync(join(root, "old", "file"), "mine");
    expect(await create("old", { git: true })).toBeNull();
    expect(readdirSync(join(root, "old"))).toEqual(["file"]);
    expect(store.state.projects).toEqual([]);
    expect(store.state.newPlaces).toEqual({});
  });

  it("says what is wrong and adds nothing", async () => {
    writeFileSync(join(root, "file"), "");
    await expect(create("file")).rejects.toThrow("Could not create the folder");
    await expect(create("a", { place: join(root, "none") })).rejects.toThrow("Folder not found");
    await expect(create("a", { place: join(root, "file") })).rejects.toThrow("Folder not found");
    // It would begin where the app was started.
    for (const place of ["src", "C:src", "\\", "/", root.slice(2)]) {
      await expect(create("a", { place })).rejects.toThrow("Folder not found");
    }
    expect(store.state.projects).toEqual([]);
    expect(readdirSync(root).sort()).toEqual(["data", "file"]);
  });

  it("remembers the place after a restart, and opens a state without one", async () => {
    await create("a");
    store.flush();
    const file = join(root, "data", "state.json");
    const again = () => new Store(join(root, "data"), () => undefined).state;
    expect(again().newPlaces).toEqual({ win: root });
    const { newPlaces, ...old } = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify(old));
    expect(again()).toMatchObject({ newPlaces: {}, projects: [{ name: "a" }] });
  });
});

describe("the name of a new folder", () => {
  const right = ["shop", "Мой проект", "a.b", ".config", "-x", "console", "com10"];
  const never = ["", " ", " a", "a ", ".", "..", "a/b", "a\\b", "a\nb", "x".repeat(201)];
  const notInWindows = ["a:b", "a?", 'a"b', "a.", "con", "NUL.txt", "Com1", "aux .js"];

  it("follows the rules of the system", () => {
    for (const env of ["win", "linux", "wsl:Ubuntu"] as EnvId[]) {
      expect(right.filter((name) => !isFolderName(env, name))).toEqual([]);
      expect(never.filter((name) => isFolderName(env, name))).toEqual([]);
    }
    for (const env of ["win", "wsl:Ubuntu"] as EnvId[]) {
      expect(notInWindows.filter((name) => isFolderName(env, name))).toEqual([]);
    }
    expect(notInWindows.filter((name) => !isFolderName("linux", name))).toEqual([]);
  });

  it("is checked for every call of the window", async () => {
    const createProject = vi.fn();
    const call = (name: string) =>
      dispatch({ createProject } as Partial<Handlers>, "createProject", [
        { env: host.env, place: "/x", name, git: false },
      ]);
    for (const name of never) expect(await call(name)).toMatchObject({ ok: false });
    expect(createProject).not.toHaveBeenCalled();
    expect(await call("shop")).toMatchObject({ ok: true });
  });
});

describe("the place of a new project", () => {
  const at = (env: EnvId, path: string) => ({ env, path }) as Project;

  it("joins the path as the system writes it", () => {
    expect(folderIn("win", "C:\\", "a")).toBe("C:\\a");
    expect(folderIn("win", "C:/dev/", "a")).toBe("C:\\dev\\a");
    expect(folderIn("linux", "/", "a")).toBe("/a");
    expect(folderIn("wsl:Ubuntu", "/home/me", "a")).toBe("/home/me/a");
  });

  it("is where the last one was made, otherwise beside the last project of the system", () => {
    const projects = [at("win", "C:\\one\\a"), at("win", "D:\\b"), at("wsl:Ubuntu", "/c")];
    expect(usualPlace("win", { projects, newPlaces: { win: "E:\\dev" } })).toBe("E:\\dev");
    expect(usualPlace("win", { projects, newPlaces: {} })).toBe("D:\\");
    expect(usualPlace("win", { projects: projects.slice(0, 1), newPlaces: {} })).toBe("C:\\one");
    expect(usualPlace("wsl:Ubuntu", { projects, newPlaces: {} })).toBe("/");
    expect(usualPlace("win", { projects: [at("win", "\\\\nas\\share\\a")], newPlaces: {} })).toBe("\\\\nas\\share");
    expect(usualPlace("win", { projects: [at("win", "\\\\nas\\share")], newPlaces: {} })).toBeUndefined();
    expect(usualPlace("wsl:Debian", { projects, newPlaces: {} })).toBeUndefined();
  });
});

it("still adds a folder that is there", async () => {
  mkdirSync(join(root, "ready"));
  expect(await addProject(store, { env: "win", path: join(root, "ready") })).toMatchObject({ name: "ready" });
});
