import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { zstdCompressSync } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saidToClaude } from "../../src/main/agents/claude/said";
import { saidToCodex } from "../../src/main/agents/codex/said";
import type { KeptSession } from "../../src/main/chat/agent";
import { DamagedIndex, TextIndex } from "../../src/main/chat/text-index";
import { linesOf } from "../../src/main/chat/text-lines";

let folder: string;
let index: TextIndex;
const file = () => join(folder, "texts.db");
const said = vi.fn(saidToClaude);
const running = () => new AbortController().signal;
const line = (text: string, type = "user", more: object = {}) =>
  `${JSON.stringify({ type, timestamp: "2026-12-01T10:00:00Z", message: { role: type, content: [{ type: "text", text }] }, ...more })}\n`;

/** The conversation in this file as the list knows it. */
function talk(sessionId: string, more: Partial<KeptSession> = {}): KeptSession {
  const path = more.file?.path ?? join(folder, `${sessionId}.jsonl`);
  const { size, mtimeMs } = statSync(path);
  const about = { env: "win", provider: "claude", title: "", folder: "", isArchived: false, updatedAt: 1 } as const;
  return { ...about, sessionId, place: "C--shop", ...more, file: { path, size, changed: mtimeMs } };
}
function save(sessionId: string, content: string): KeptSession {
  writeFileSync(join(folder, `${sessionId}.jsonl`), content);
  return talk(sessionId);
}
/** Later than before, however coarse the clock of the disk is. */
function add(sessionId: string, content: string): KeptSession {
  const path = join(folder, `${sessionId}.jsonl`);
  const { mtimeMs } = statSync(path);
  appendFileSync(path, content);
  utimesSync(path, new Date(), new Date(mtimeMs + 5000));
  return talk(sessionId);
}
const read = (sessions: KeptSession[], signal = running()) => index.read(sessions, said, signal);
const found = (query: string) =>
  index
    .find(query)
    .map(({ sessionId }) => sessionId)
    .sort();

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ade-texts-"));
  index = new TextIndex(file());
  said.mockClear();
});
afterEach(() => {
  index.close();
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true });
});

it("finds words and parts of words whatever their case, all of them in one message", async () => {
  const one = save("one", line("Почини ОШИБКУ в терминале") + line("The Terminal is repaired", "assistant"));
  const two = save("two", line("ошибка") + line("терминал"));
  expect(await read([one, two])).toEqual({ left: 0, total: (one.file?.size ?? 0) + (two.file?.size ?? 0) });
  expect(found("ошибк")).toEqual(["one", "two"]);
  expect(found("терминал ОШИБК")).toEqual(["one"]);
  expect(found("TERMINAL repair")).toEqual(["one"]);
  expect(found("nothing")).toEqual([]);
  await read([save("city", line("İstanbul"))]);
  expect([found("İstanbul"), found("İSTANB")]).toEqual([["city"], ["city"]]);
  // Shorter ones only narrow what the others have found.
  expect(found("ошибк в")).toEqual(["one"]);
  expect(found("в")).toEqual([]);
  // Signs of the language of queries are only letters here.
  expect(found('"терминал" OR')).toEqual([]);
  save("three", line('say "hello world" NOT now*'));
  await read([talk("three")]);
  expect(found('"hello NOT now*')).toEqual(["three"]);
});

it("quotes the newest message and counts them", async () => {
  const long = `${"many words ".repeat(20)}and the needle\n\nin ${"other words ".repeat(30)}`;
  await read([save("one", line("an old needle") + line(long, "assistant", { timestamp: "2026-12-02T10:00:00Z" }))]);
  const [match] = index.find("needle");
  expect(match).toMatchObject({ env: "win", provider: "claude", sessionId: "one", place: "C--shop", count: 2 });
  expect([match.isMine, match.at]).toEqual([false, Date.parse("2026-12-02T10:00:00Z")]);
  expect(match.quote).toMatch(/^…words many .* and the needle in other words .*…$/);
  expect(match.quote.length).toBeLessThan(230);
  // A small one of these letters has two signs.
  await read([save("two", line(`${"İ ".repeat(100)}the thread`))]);
  expect(index.find("thread")[0].quote).toContain("the thread");
  // Shorter words stand at many places.
  await read([save("three", line(`${"in the shop ".repeat(30)}a zebra`))]);
  expect(index.find("in the zebra")[0].quote).toContain("a zebra");
});

it("reads only the new end of a file, also after a new start", async () => {
  const one = save("one", line("first words") + line("cut off").slice(0, 20));
  await read([one]);
  expect(said).toHaveBeenCalledTimes(1);
  await read([one]);
  expect(said).toHaveBeenCalledTimes(1);
  index.close();
  index = new TextIndex(file());
  const more = add("one", `${line("cut off").slice(20)}${line("second words")}`);
  expect(await read([more])).toMatchObject({ left: 0 });
  expect(said).toHaveBeenCalledTimes(3);
  expect(found("cut off")).toEqual(["one"]);
  expect(index.find("words")[0].count).toBe(2);

  // Another content under the same name is read from its beginning.
  writeFileSync(join(folder, "one.jsonl"), line("quite another story, longer than the one before it was ".repeat(9)));
  await read([add("one", line("the end"))]);
  expect(found("second words")).toEqual([]);
  expect(found("another story")).toEqual(["one"]);
});

it("keeps what was read before a stop and goes on from there", async () => {
  const lines = Array.from({ length: 30 }, (_, number) => line(`message ${number} ${"x".repeat(300_000)}`));
  const one = save("one", lines.join(""));
  const own = new AbortController();
  said.mockImplementation((bytes) => {
    // As in the thread: a stop comes between two pieces of the file.
    if (said.mock.calls.length === 10) setImmediate(() => own.abort());
    return saidToClaude(bytes);
  });
  const { left, total } = await read([one], own.signal);
  expect(left).toBeGreaterThan(0);
  expect(left).toBeLessThan(total);
  expect(found("message 0")).toEqual(["one"]);
  expect(found("message 29")).toEqual([]);
  expect(await read([one])).toEqual({ left: 0, total });
  expect(said).toHaveBeenCalledTimes(30);
  expect(index.find("message")[0].count).toBe(30);
});

it("returns after a while so that the window can show how far it is", async () => {
  const sessions = ["one", "two", "three"].map((name) => save(name, line(name)));
  const now = vi.spyOn(Date, "now");
  let time = 0;
  now.mockImplementation(() => {
    time += 400;
    return time;
  });
  const { left, total } = await read(sessions);
  expect(left).toBeGreaterThan(0);
  expect(left).toBeLessThan(total);
  now.mockRestore();
  expect(await read(sessions)).toEqual({ left: 0, total });
});

it("forgets a conversation at once, or one copy of it, also while it is being read", async () => {
  const words = line("a secret word");
  const [one, two] = [save("one", words), save("two", words)];
  const copy = { ...talk("one"), place: "D--shop" };
  await read([one, two, copy]);
  expect(index.find("secret")).toHaveLength(3);
  index.remove(copy);
  expect(index.find("secret").map(({ sessionId, place }) => [sessionId, place])).toEqual([
    ["one", "C--shop"],
    ["two", "C--shop"],
  ]);
  index.remove({ env: "win", provider: "claude", sessionId: "one" });
  expect(found("secret")).toEqual(["two"]);
  index.keep("win", "codex", []);
  expect(found("secret")).toEqual(["two"]);
  index.keep("win", "claude", []);
  expect(found("secret")).toEqual([]);
  // Also not in the file beside it, and before the index is closed.
  for (const name of [file(), `${file()}-wal`]) expect(readFileSync(name).includes("secret")).toBe(false);

  said.mockImplementationOnce((bytes) => {
    index.remove(one);
    return saidToClaude(bytes);
  });
  await read([one]);
  expect(found("secret")).toEqual([]);
});

it("is deleted from the disk, and stays away if that happens while it is read", async () => {
  const one = save("one", line("a secret word"));
  await read([one]);
  expect(index.size()).toBeGreaterThan(0);
  const own = new AbortController();
  const reading = read([add("one", line("more"))], own.signal);
  own.abort();
  index.clear();
  await reading;
  expect([index.size(), existsSync(file())]).toEqual([0, false]);
  expect(await read([talk("one")])).toMatchObject({ left: 0 });
  expect(index.find("secret")[0].count).toBe(1);
});

it("begins anew if it is damaged or of another version", async () => {
  const one = save("one", line("some words"));
  await read([one]);
  index.close();
  for (const suffix of ["-wal", "-shm"]) rmSync(`${file()}${suffix}`, { force: true });
  writeFileSync(file(), "no database at all, but something else".repeat(100));
  vi.spyOn(console, "error").mockReturnValue(undefined);
  index = new TextIndex(file());
  expect(found("words")).toEqual([]);
  await read([one]);
  expect(found("words")).toEqual(["one"]);
});

it("is read anew if a part of it is damaged", async () => {
  const one = save("one", line("needle ".repeat(20_000)));
  await read([one]);
  index.close();
  const bytes = readFileSync(file());
  bytes.fill(0xff, 4096, bytes.length - 4096);
  writeFileSync(file(), bytes);
  vi.spyOn(console, "error").mockReturnValue(undefined);
  index = new TextIndex(file());
  expect(() => index.find("needle")).toThrow(DamagedIndex);
  expect(index.find("needle")).toEqual([]);
  await read([one]);
  expect(found("needle")).toEqual(["one"]);
});

it("tells of a failure of the index and goes on after it", async () => {
  const one = save("one", line("needle"));
  await read([]);
  const other = new DatabaseSync(file());
  other.exec("BEGIN IMMEDIATE");
  await expect(read([one])).rejects.toThrow("locked");
  other.exec("ROLLBACK");
  other.close();
  expect(await read([one])).toMatchObject({ left: 0 });
  expect(found("needle")).toEqual(["one"]);
});

it("tries a file that could not be read again only when it is asked to, and tells of it", async () => {
  vi.spyOn(console, "error").mockReturnValue(undefined);
  const one = save("one", line("needle"));
  renameSync(join(folder, "one.jsonl"), join(folder, "away"));
  expect(await read([one])).toMatchObject({ left: 0, missing: 1 });
  renameSync(join(folder, "away"), join(folder, "one.jsonl"));
  expect(await read([one])).toMatchObject({ left: 0, missing: 1 });
  expect(await index.read([one], said, running(), true)).toEqual({ left: 0, total: one.file?.size });
  expect(found("needle")).toEqual(["one"]);
});

it("misses no file of a conversation the user deletes meanwhile", async () => {
  vi.spyOn(console, "error").mockReturnValue(undefined);
  const [one, two] = [save("one", line("words")), save("two", line("words"))];
  said.mockImplementationOnce((bytes) => {
    rmSync(join(folder, "two.jsonl"));
    index.remove({ env: "win", provider: "claude", sessionId: "two" });
    return saidToClaude(bytes);
  });
  expect((await read([one, two])).missing).toBeUndefined();
  expect(found("words")).toEqual(["one"]);
});

it("does not try a file again that cannot be read until it changes", async () => {
  vi.spyOn(console, "error").mockReturnValue(undefined);
  const gone = { ...save("one", line("words")) };
  rmSync(join(folder, "one.jsonl"));
  expect(await read([gone, save("two", line("words"))])).toMatchObject({ left: 0 });
  expect(found("words")).toEqual(["two"]);
  const back = save("one", line("words again"));
  await read([{ ...back, file: { ...(back.file ?? { path: "", size: 0 }), changed: (back.file?.changed ?? 0) + 1 } }]);
  expect(found("words")).toEqual(["one", "two"]);
});

it("leaves out what the agents themselves have written", () => {
  const claude = (content: string) => saidToClaude(Buffer.from(content))?.text;
  expect(claude(line("typed"))).toBe("typed");
  expect(claude(line("answered", "assistant"))).toBe("answered");
  expect(claude(line("x", "user", { isMeta: true }))).toBeUndefined();
  expect(claude(line("x", "user", { isCompactSummary: true }))).toBeUndefined();
  expect(claude(line("x", "assistant", { isSidechain: true }))).toBeUndefined();
  expect(claude(line("<system-reminder>x</system-reminder>"))).toBeUndefined();
  const result = { message: { role: "user", content: [{ type: "tool_result", content: "x" }] } };
  expect(claude(line("", "user", result))).toBeUndefined();
  expect(claude(line('about "type":"tool_result"'))).toBe('about "type":"tool_result"');
  const command = "<command-message>review</command-message>\n<command-name>/review</command-name>\n";
  expect(claude(line(`${command}<command-args>the shop</command-args>`))).toBe("/review the shop");
  expect(claude(line("<bash-input>dir</bash-input>"))).toBeUndefined();
  const parts = ["<ide_opened_file>x</ide_opened_file>", "<system-reminder>x</system-reminder>", "<div> is typed"];
  const content = parts.map((text) => ({ type: "text", text }));
  const marked = { origin: { kind: "human" }, message: { role: "user", content } };
  expect(claude(line("", "user", marked))).toBe("<div> is typed");
  const error = { role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "API Error" }] };
  expect(claude(line("", "assistant", { message: error }))).toBeUndefined();

  const codex = (role: string, texts: string[], type = "message") => {
    const content = texts.map((text) => ({ type: "input_text", text }));
    return saidToCodex(
      Buffer.from(JSON.stringify({ timestamp: "", type: "response_item", payload: { type, role, content } })),
    );
  };
  expect(codex("user", ["<environment_context>x</environment_context>", "typed"])).toEqual({
    text: "typed",
    isMine: true,
  });
  expect(codex("user", ["# AGENTS.md instructions for C:\\x"])).toBeUndefined();
  expect(codex("user", ["<skill>\n<name>x</name> x</skill>"])).toBeUndefined();
  expect(codex("user", ["<image name=[Image #1]>", "</image>", "typed"])?.text).toBe("typed");
  expect(codex("user", ["<div> is typed"])?.text).toBe("<div> is typed");
  expect(codex("assistant", ["answered"])).toMatchObject({ text: "answered", isMine: false });
  expect(codex("developer", ["x"])).toBeUndefined();
  expect(codex("assistant", ["x"], "reasoning")).toBeUndefined();
});

it("reads the packed files of Codex", async () => {
  const path = join(folder, "rollout.jsonl.zst");
  const entry = (text: string) => ({
    ...{ timestamp: "2026-12-01T10:00:00Z", type: "response_item" },
    payload: { type: "message", role: "user", content: [{ type: "input_text", text }] },
  });
  const pack = (...texts: string[]) =>
    writeFileSync(path, zstdCompressSync(texts.map((text) => `${JSON.stringify(entry(text))}\n`).join("")));
  const one = () => talk("one", { provider: "codex", place: undefined, file: { path, size: 0, changed: 0 } });
  pack("packed words", "x".repeat(5_000_000));
  expect(await index.read([one()], saidToCodex, running())).toMatchObject({ left: 0 });
  expect(index.find("packed")).toMatchObject([{ sessionId: "one", provider: "codex", place: undefined }]);
  pack("packed words", "more words");
  utimesSync(path, new Date(), new Date(Date.now() + 5000));
  await index.read([one()], saidToCodex, running());
  expect(index.find("words")[0].count).toBe(2);
});

it("leaves out only the lines that are too long", async () => {
  const path = join(folder, "long.txt");
  writeFileSync(path, `one\n${"x".repeat(3_000_000)}\ntwo\n\nthree`);
  const lines: string[] = [];
  let end = 0;
  for await (const part of linesOf(path, 0, 1000)) {
    lines.push(...part.lines.map(String));
    end = part.end;
  }
  expect(lines).toEqual(["one", "two", ""]);
  expect(end).toBe(statSync(path).size - "three".length);
  const rest: string[] = [];
  for await (const part of linesOf(path, 4 + 3_000_001)) rest.push(...part.lines.map(String));
  expect(rest).toEqual(["two", ""]);
});
