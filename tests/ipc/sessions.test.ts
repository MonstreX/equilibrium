import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Search } from "../../src/main/chat/agent";
import type { Chats } from "../../src/main/chat/chats";
import { Listed } from "../../src/main/chat/listed";
import { Searches } from "../../src/main/ipc/searches";
import { sessionHandlers } from "../../src/main/ipc/sessions";
import { textHandlers } from "../../src/main/ipc/texts";
import type { Store } from "../../src/main/store";
import type { SavedSession, SessionRef, TextMatch } from "../../src/shared/api";
import type { Chain } from "../../src/shared/session-choice";
import { setLanguage, t } from "../../src/shared/texts";

let root: string;
let saved: Partial<SavedSession>[];
const sessions = {
  list: vi.fn(async (..._asked: unknown[]) => saved),
  ...{
    rename: vi.fn(async () => undefined),
    archive: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
  },
};
const state = {
  ...{ projects: [] as object[], tabs: [] as object[], skippedSystems: [] as string[] },
  chains: [] as Chain[],
  settings: { hiddenDistros: ["Hidden"], searchTexts: true },
};
const run = vi.hoisted(() => ({ listDistros: vi.fn(), runningDistros: vi.fn(), runIn: vi.fn() }));
vi.mock("../../src/main/env/run", async (original) => ({ ...(await original<object>()), ...run }));
const store = {
  state,
  project: (wanted: string) => state.projects.find((one) => (one as { id: string }).id === wanted),
  update: (change: (now: typeof state) => void) => change(state),
};
const chats = { provider: () => ({ sessions }) } as unknown as Chats;
const texts = {
  read: vi.fn(async (..._asked: unknown[]) => ({ left: 0, total: 0 })),
  find: vi.fn(async (): Promise<TextMatch[]> => []),
  ...{ keep: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  ...{ size: vi.fn(async () => 5), clear: vi.fn(async () => undefined) },
};
let desk: ReturnType<typeof sessionHandlers> & ReturnType<typeof textHandlers>;
const session: SessionRef = { env: "win", provider: "claude", sessionId: "s" };

beforeEach(() => {
  setLanguage("en");
  vi.clearAllMocks();
  root = realpathSync(mkdtempSync(join(tmpdir(), "ade-sessions-")));
  state.projects = [];
  state.tabs = [];
  run.runningDistros.mockResolvedValue(["Old", "New"]);
  state.settings.searchTexts = true;
  const parts = { store: store as unknown as Store, chats, listed: new Listed(join(root, "sessions.json")) };
  const all = { ...parts, texts, searches: new Searches() };
  desk = { ...sessionHandlers(all), ...textHandlers(all) };
});
afterEach(() => rmSync(root, { recursive: true }));

it("tells the project of each folder, however it is written and also behind a link", async () => {
  mkdirSync(join(root, "real"));
  symlinkSync(join(root, "real"), join(root, "link"), "junction");
  state.projects = [
    { id: "a", env: "win", path: "C:\\Shop\\" },
    { id: "b", env: "win", path: join(root, "link") },
    { id: "c", env: "wsl:Ubuntu", path: "/home/me/shop" },
  ];
  const folders = ["c:\\shop", join(root, "real"), "C:\\shop\\inside", "/home/me/shop", ""];
  saved = folders.map((folder) => ({ env: "win", folder }));
  const { sessions: found } = await desk.listSessions({ env: "win" }, "claude");
  expect(found.map(({ projectId }) => projectId)).toEqual(["a", "b", undefined, undefined, undefined]);
  expect(sessions.list).toHaveBeenCalledWith("win", undefined, expect.anything());
  // One that has moved with its project is there now. Paths with the same folder at Claude Code are kept apart.
  saved = [
    { env: "win", folder: "D:\\old", place: "C---hop" },
    { env: "win", folder: "C:\\Shop", place: "C--Shop" },
    { env: "win", folder: "C:/Shop", place: "C--Shop" },
    { env: "win", folder: "C:\\.hop", place: "C---hop" },
  ];
  state.projects.push({ id: "d", env: "win", path: "C:\\-hop" });
  const { sessions: moved } = await desk.listSessions({ env: "win" }, "claude");
  expect(moved.map(({ projectId, folder }) => [projectId, folder])).toEqual([
    ["d", "C:\\-hop"],
    ["a", "C:\\Shop"],
    ["a", "C:/Shop"],
    [undefined, "C:\\.hop"],
  ]);
  // Those of a project are its own, wherever its file says they were held.
  const { sessions: own } = await desk.listSessions({ projectId: "b" }, "claude");
  expect(sessions.list).toHaveBeenLastCalledWith("win", join(root, "link"), expect.anything());
  expect(new Set(own.map(({ projectId }) => projectId))).toEqual(new Set(["b"]));
});

it("names the systems, but not those the user has hidden, and remembers which are not wanted", async () => {
  run.listDistros.mockResolvedValue(["Ubuntu", "Hidden", "Old"]);
  run.runningDistros.mockResolvedValue(["Ubuntu", "Hidden"]);
  expect(await desk.listSystems()).toEqual([
    { env: "win", isRunning: true },
    { env: "wsl:Ubuntu", isRunning: true },
    { env: "wsl:Old", isRunning: false },
  ]);
  for (const env of ["wsl:Ubuntu", "win", "wsl:Ubuntu"] as const) desk.skipSystem(env, true);
  expect(state.skippedSystems).toEqual(["win", "wsl:Ubuntu"]);
  desk.skipSystem("win", false);
  expect(state.skippedSystems).toEqual(["wsl:Ubuntu"]);
});

it("shows what is kept with its projects, and starts no system for that", async () => {
  run.runIn.mockResolvedValue({ code: 1, stdout: "", stderr: "" });
  saved = [
    { env: "wsl:Old", folder: "/home/me/shop", sessionId: "s", title: "The shop", beside: "[1,null]" },
  ] as object[];
  await desk.listSessions({ env: "wsl:Old" }, "claude");
  state.projects = [{ id: "c", env: "wsl:Old", path: "/home/me/shop" }];
  run.runIn.mockClear();
  const [kept] = await desk.keptSessions();
  expect(kept).toMatchObject({ env: "wsl:Old", provider: "claude", at: expect.any(Number) });
  expect(kept.sessions).toEqual([
    { env: "wsl:Old", folder: "/home/me/shop", sessionId: "s", title: "The shop", projectId: "c", isOld: true },
  ]);
  expect(run.runIn).not.toHaveBeenCalled();
  // Changes of the user are kept without another search.
  await desk.renameSession({ ...session, env: "wsl:Old" }, "Our shop");
  expect((await desk.keptSessions())[0].sessions[0].title).toBe("Our shop");
  await desk.deleteSession({ ...session, env: "wsl:Old" });
  expect((await desk.keptSessions())[0].sessions).toEqual([]);
  state.settings.hiddenDistros.push("Old");
  expect(await desk.keptSessions()).toEqual([]);
  state.settings.hiddenDistros.pop();
  sessions.rename.mockRejectedValueOnce(new Error("gone"));
  await expect(desk.renameSession(session, "x")).rejects.toThrow("gone");
});

it("stops the search in one system or in all of them", async () => {
  const searches: Search[] = [];
  sessions.list.mockImplementation(async (...[, , search]: unknown[]) => {
    const { signal } = search as Search;
    searches.push(search as Search);
    await new Promise((stopped) => signal.addEventListener("abort", stopped));
    return [];
  });
  state.projects = [{ id: "p", env: "win", path: root }];
  const listing = [
    ...(["win", "wsl:Old", "wsl:New"] as const).map((env) => desk.listSessions({ env }, "claude")),
    desk.listSessions({ projectId: "p" }, "claude"),
  ];
  await vi.waitFor(() => expect(searches).toHaveLength(4));
  desk.stopListing("wsl:Old");
  expect(searches.filter(({ signal }) => signal.aborted)).toHaveLength(1);
  expect(await listing[1]).toEqual({ sessions: [], isWhole: false });
  desk.stopListing();
  expect(await Promise.all(listing)).toEqual(listing.map(() => ({ sessions: [], isWhole: false })));
  sessions.list.mockImplementation(async () => saved);
});

it("looks into a system that is not running only if the user starts it", async () => {
  run.runningDistros.mockResolvedValue(["New"]);
  run.runIn.mockResolvedValue({ code: 1, stdout: "", stderr: "" });
  saved = [];
  const where = { env: "wsl:Old" } as const;
  expect(await desk.listSessions(where, "claude")).toEqual({ sessions: [], isWhole: false, isStopped: true });
  expect(await desk.goneFolders("wsl:Old", ["/home/me/shop"])).toEqual([]);
  state.projects = [{ id: "far", env: "wsl:Old", path: "/home/me/shop" }];
  const own = await desk.listSessions({ projectId: "far" }, "claude");
  expect(own).toEqual({ sessions: [], isWhole: false, isStopped: true });
  expect(sessions.list).not.toHaveBeenCalled();
  expect(run.runIn).not.toHaveBeenCalled();
  expect(await desk.listSessions(where, "claude", true)).toEqual({ sessions: [], isWhole: true });
  expect(await desk.listSessions({ projectId: "far" }, "claude", true)).toEqual({ sessions: [], isWhole: true });
  expect(await desk.listSessions({ env: "wsl:New" }, "claude")).toEqual({ sessions: [], isWhole: true });
});

it("reads the texts of what the list has found, and only of that", async () => {
  const file = { path: "C:\\x.jsonl", size: 9, changed: 1 };
  saved = [
    { env: "win", sessionId: "a", folder: "C:\\Shop", place: "C--Shop", file },
    { env: "win", sessionId: "b", folder: "C:\\other", place: "C--other", file },
  ] as object[];
  state.projects = [{ id: "p", env: "win", path: "C:\\Shop" }];
  const { sessions: found } = await desk.listSessions({ env: "win" }, "claude");
  // Where a file lies is not for the window.
  expect(found.some((one) => "file" in one)).toBe(false);
  expect(texts.keep).toHaveBeenCalledWith("win", "claude", saved);
  const read = () => texts.read.mock.lastCall?.[0];
  await desk.readTexts({ env: "win" }, "claude");
  expect(read()).toEqual(saved);
  await desk.readTexts({ projectId: "p" }, "claude");
  expect(read()).toEqual([saved[0]]);
  await desk.readTexts({ env: "win" }, "codex");
  expect(read()).toEqual([]);
  // Codex may have written the drive in another way, and all of them are shown.
  const here = { env: "win", provider: "codex", file };
  const all = saved;
  saved = [
    { ...here, sessionId: "c", folder: "C:\\Shop" },
    { ...here, sessionId: "d", folder: "c:\\Shop" },
  ] as object[];
  await desk.listSessions({ projectId: "p" }, "codex");
  await desk.readTexts({ projectId: "p" }, "codex", true);
  expect(read()).toEqual(saved);
  expect(texts.read.mock.lastCall?.[3]).toBe(true);
  saved = all;
  texts.keep.mockClear();
  await desk.listSessions({ projectId: "p" }, "claude");
  expect(texts.keep).not.toHaveBeenCalled();
  // A system is not started for it, whether the user looks at a project or not.
  texts.read.mockClear();
  expect(await desk.readTexts({ env: "wsl:Asleep" }, "claude")).toMatchObject({ left: 0, isStopped: true });
  expect(texts.read).not.toHaveBeenCalled();
});

it("neither reads nor finds texts if the user wants no index, and forgets those of a deleted conversation", async () => {
  // Whatever is wrong with the index, the conversation is gone.
  texts.remove.mockRejectedValueOnce(new Error("disk full"));
  await desk.deleteSession(session);
  expect(texts.remove).toHaveBeenCalledWith(session);
  await desk.findTexts("words");
  expect(texts.find).toHaveBeenCalledWith("words");
  texts.find.mockClear();
  state.settings.searchTexts = false;
  expect(await desk.findTexts("words")).toEqual([]);
  expect(await desk.readTexts({ env: "win" }, "claude")).toEqual({ left: 0, total: 0 });
  expect(texts.find).not.toHaveBeenCalled();
  expect(texts.read).not.toHaveBeenCalled();
});

it("deletes all conversations of a chat or none", async () => {
  const older = [
    { ...session, sessionId: "a" },
    { ...session, sessionId: "b" },
  ];
  state.chains = [{ sessionId: "s", before: [] }];
  state.tabs = [{ id: "t", kind: "chat", title: "The shop", sessionId: "s" }];
  await expect(desk.deleteSession(session, older)).rejects.toThrow("open in “The shop”");
  expect(sessions.remove).not.toHaveBeenCalled();
  state.tabs = [];
  // The agent of the last one cannot do it: nothing is gone, and the chat is whole.
  sessions.remove.mockRejectedValueOnce(new Error("Helper cannot do this"));
  await expect(desk.deleteSession(session, older)).rejects.toThrow("cannot do this");
  expect(sessions.remove.mock.calls).toEqual([["win", "s", undefined]]);
  expect(state.chains).toHaveLength(1);
  // That of an older one cannot: the others go, and the user learns of it. One that is gone already is no failure.
  sessions.remove.mockClear();
  sessions.remove.mockResolvedValueOnce(undefined);
  sessions.remove.mockRejectedValueOnce(new Error(t().conversation.gone));
  sessions.remove.mockRejectedValueOnce(new Error("It cannot do this."));
  expect(await desk.deleteSession(session, older)).toEqual([{ sessionId: "b", reason: "Claude: It cannot do this." }]);
  expect(sessions.remove).toHaveBeenCalledTimes(3);
  expect(state.chains).toEqual([]);
  expect(await desk.deleteSession(session, older)).toEqual([]);
});

it("tells which folders are gone, but not of a drive that is away", async () => {
  const asked = [root, join(root, "none"), "Q:\\shop"];
  expect(await desk.goneFolders("win", asked)).toEqual([join(root, "none")]);
});

it("neither archives nor deletes a conversation that is open in a tab", async () => {
  state.tabs = [{ id: "t", kind: "chat", title: "The shop", sessionId: "s" }];
  await expect(desk.deleteSession(session)).rejects.toThrow("open in “The shop”");
  await expect(desk.archiveSession(session, true)).rejects.toThrow("open in “The shop”");
  expect(sessions.remove).not.toHaveBeenCalled();
  expect(sessions.archive).not.toHaveBeenCalled();
  // Neither a name nor the way back does any harm.
  await desk.archiveSession(session, false);
  expect(sessions.archive).toHaveBeenCalledWith("win", "s", false);
  await desk.renameSession(session, "Our shop");
  expect(sessions.rename).toHaveBeenCalledWith("win", "s", "Our shop");
  state.tabs = [];
  await desk.archiveSession(session, true);
  await desk.deleteSession({ ...session, place: "C--shop" });
  expect(sessions.archive).toHaveBeenCalledWith("win", "s", true);
  expect(sessions.remove).toHaveBeenCalledWith("win", "s", "C--shop");
});
