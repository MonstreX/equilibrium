import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import * as files from "../../src/main/agents/claude/file";
import { claudeSessions } from "../../src/main/agents/claude/sessions";
import type { KeptSession, Search } from "../../src/main/chat/agent";
import { Listed } from "../../src/main/chat/listed";

vi.mock("../../src/main/agents/claude/file", { spy: true });

/** One for all tests: the app asks for the folder of the user only once. */
const home = mkdtempSync(join(tmpdir(), "ade-listed-"));
const file = join(home, "sessions.json");
const place = join(home, ".claude", "projects", "C--shop");
const asked: Search[] = [];
/** The real one, whose questions can be seen. */
const keeper: Pick<typeof claudeSessions, "list"> = {
  list: (env, path, search) => {
    if (search) asked.push(search);
    return claudeSessions.list(env, path, search);
  },
};
const read = vi.mocked(files.searchEdges);
const idOf = (index: number) => `${String(index).padStart(8, "0")}-1111-4111-8111-111111111111`;
function save(index: number, text: string): string {
  const entry = { type: "user", uuid: "u", parentUuid: null, sessionId: idOf(index), cwd: "C:\\shop" };
  const path = join(place, `${idOf(index)}.jsonl`);
  writeFileSync(path, `${JSON.stringify({ ...entry, message: { role: "user", content: text } })}\n`);
  return path;
}
const list = async (listed: Listed, signal = new AbortController().signal, path?: string) => {
  const where = { env: "win", provider: "claude", path, place: path && "C--shop" } as const;
  const { sessions, isWhole } = await listed.read(where, keeper, signal);
  return { titles: sessions.map(({ title }) => title).sort(), isWhole };
};
const titlesIn = (listed: Listed) =>
  listed
    .all()
    .flatMap(({ sessions }) => sessions.map(({ title }) => title))
    .sort();

beforeEach(() => {
  vi.stubEnv("USERPROFILE", home);
  rmSync(join(home, ".claude"), { recursive: true, force: true });
  rmSync(file, { force: true });
  mkdirSync(place, { recursive: true });
  read.mockClear();
  asked.length = 0;
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true });
});

it("reads only the files that have changed, also after a new start", async () => {
  const changed = save(1, "one");
  save(2, "two");
  save(3, "three");
  save(4, "four");
  expect(await list(new Listed(file))).toEqual({ titles: ["four", "one", "three", "two"], isWhole: true });
  expect(read).toHaveBeenCalledTimes(4);

  const again = new Listed(file);
  expect(titlesIn(again)).toEqual(["four", "one", "three", "two"]);
  expect(again.all()[0].at).toBeGreaterThan(Date.now() - 60_000);
  read.mockClear();
  save(1, "one more");
  // A new name leaves the time of the file, and the archive is not in the file at all.
  await claudeSessions.rename("win", idOf(2), "The second");
  await claudeSessions.archive("win", idOf(3), true);
  rmSync(join(place, `${idOf(4)}.jsonl`));
  save(5, "five");
  expect((await list(again)).titles).toEqual(["The second", "five", "one more", "three"]);
  expect(read.mock.calls.map(([path]) => path.slice(place.length + 1, place.length + 9)).sort()).toEqual([
    ...["00000001", "00000002", "00000003", "00000005"],
  ]);
  expect(again.all()[0].sessions.find(({ sessionId }) => sessionId === idOf(3))?.isArchived).toBe(true);
  read.mockClear();
  await list(again);
  expect(read).not.toHaveBeenCalled();

  // The same size with another time is another content.
  const { size } = statSync(changed);
  save(1, "ONE MORE");
  expect(statSync(changed).size).toBe(size);
  utimesSync(changed, new Date(), new Date(Date.now() + 5000));
  expect((await list(again)).titles).toContain("ONE MORE");
});

it("returns a part when it is stopped, and goes on from there", async () => {
  for (let index = 0; index < 100; index++) save(index, `talk ${index}`);
  const listed = new Listed(file);
  const own = new AbortController();
  const { searchEdges } = await vi.importActual<typeof files>("../../src/main/agents/claude/file");
  read.mockImplementation((path, find) => {
    if (read.mock.calls.length === 40) own.abort();
    return searchEdges(path, find);
  });
  const { titles, isWhole } = await list(listed, own.signal);
  expect(isWhole).toBe(false);
  expect(titles.length).toBeGreaterThanOrEqual(40);
  expect(titles.length).toBeLessThan(100);
  // Nobody may take it for all of them.
  expect(listed.all()[0].at).toBeUndefined();
  expect(titlesIn(listed)).toEqual(titles);
  read.mockClear();
  expect((await list(listed)).titles).toHaveLength(100);
  expect(read).toHaveBeenCalledTimes(100 - titles.length);
  expect(listed.all()[0].at).toBeDefined();
});

it("keeps the changes of the user, also for the next start", async () => {
  save(1, "one");
  save(2, "two");
  const listed = new Listed(file);
  await list(listed);
  const about = { env: "win", provider: "claude", place: "C--shop" } as const;
  listed.change({ ...about, sessionId: idOf(1) }, { title: "First" });
  listed.change({ ...about, sessionId: idOf(2), place: "elsewhere" }, null);
  expect(titlesIn(new Listed(file))).toEqual(["First", "two"]);
  listed.change({ ...about, sessionId: idOf(2) }, null);
  expect(titlesIn(new Listed(file))).toEqual(["First"]);
  expect(readFileSync(file, "utf8")).not.toContain("two");
});

it.each([true, false])("does not bring back what the user changes during a search, whole: %s", async (isWhole) => {
  for (const [index, text] of ["none", "one", "two", "three"].entries()) save(index, text);
  const listed = new Listed(file);
  await list(listed);
  const own = new AbortController();
  // The search has read all files before the changes.
  const late: typeof keeper = {
    list: async (...asked) => {
      const sessions = await keeper.list(...asked);
      const ref = { env: "win", provider: "claude", place: "C--shop" } as const;
      listed.change({ ...ref, sessionId: idOf(0) }, null);
      listed.change({ ...ref, sessionId: idOf(1) }, { title: "First" });
      listed.change({ ...ref, sessionId: idOf(2) }, { isArchived: true });
      listed.change({ ...ref, provider: "codex", sessionId: idOf(3) }, null);
      if (!isWhole) own.abort();
      return sessions;
    },
  };
  const found = await listed.read({ env: "win", provider: "claude" }, late, own.signal);
  expect(found.isWhole).toBe(isWhole);
  for (const sessions of [found.sessions, new Listed(file).all()[0].sessions]) {
    const known = sessions.map(({ title, isArchived }) => [title, isArchived]);
    expect(new Set(known)).toEqual(
      new Set([
        ["First", false],
        ["two", true],
        ["three", false],
      ]),
    );
    expect(known).toHaveLength(3);
  }
});

it("does not read a file without a conversation again until it changes", async () => {
  save(1, "one");
  const empty = join(place, `${idOf(2)}.jsonl`);
  writeFileSync(empty, `${JSON.stringify({ type: "summary", summary: "x" })}\n`);
  expect((await list(new Listed(file))).titles).toEqual(["one"]);
  const listed = new Listed(file);
  read.mockClear();
  expect((await list(listed)).titles).toEqual(["one"]);
  await list(listed);
  expect(read).not.toHaveBeenCalled();
  save(2, "two");
  expect((await list(listed)).titles).toEqual(["one", "two"]);
  expect(read).toHaveBeenCalledTimes(1);
});

it("reads the changed files of a project only, and keeps those of the others", async () => {
  save(1, "one");
  const other = join(place, "..", "C--other");
  mkdirSync(other);
  writeFileSync(join(other, `${idOf(9)}.jsonl`), readFileSync(save(9, "nine")));
  rmSync(join(place, `${idOf(9)}.jsonl`));
  const listed = new Listed(file);
  await list(listed);
  const { at } = listed.all()[0];
  read.mockClear();
  save(2, "two");
  const signal = new AbortController().signal;
  expect(await list(listed, signal, "C:\\shop")).toEqual({ titles: ["one", "two"], isWhole: true });
  expect(read).toHaveBeenCalledTimes(1);
  expect(titlesIn(listed)).toEqual(["nine", "one", "two"]);
  // That was not a search for all of them.
  expect(listed.all()[0].at).toBe(at);
  rmSync(join(place, `${idOf(1)}.jsonl`));
  const stopped = new AbortController();
  stopped.abort();
  await list(listed, stopped.signal, "C:\\shop");
  expect(titlesIn(listed)).toEqual(["nine", "one", "two"]);
  await list(listed, signal, "C:\\shop");
  expect(titlesIn(listed)).toEqual(["nine", "two"]);
});

it("forgets the conversations of Codex that a project has no more", async () => {
  const thread = (sessionId: string, folder: string): KeptSession => ({
    ...{ env: "win", provider: "codex", sessionId, title: sessionId, folder, isArchived: false, updatedAt: 1 },
  });
  const listed = new Listed(file);
  const { signal } = new AbortController();
  const all = [thread("a", "C:\\shop"), thread("b", "C:\\shop"), thread("c", "C:\\other")];
  await listed.read({ env: "win", provider: "codex" }, { list: async () => all }, signal);
  const where = { env: "win", provider: "codex", path: "C:\\shop", place: "C--shop" } as const;
  await listed.read(where, { list: async () => [all[1]] }, signal);
  expect(titlesIn(listed)).toEqual(["b", "c"]);
});

it("begins anew if the file is damaged or of another version", () => {
  expect(new Listed(file).all()).toEqual([]);
  for (const text of ["{", "null", '{"version":0,"lists":[{"env":"win"}]}', '{"version":1}']) {
    writeFileSync(file, text);
    expect(new Listed(file).all(), text).toEqual([]);
  }
});
