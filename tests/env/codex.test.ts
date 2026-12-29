import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, expect, it, vi } from "vitest";
import { findThread, hasThreads, listThreads } from "../../src/main/agents/codex/server";
import { readLines } from "../../src/main/agents/rpc";

const asked: { method: string; params: Record<string, unknown> }[] = [];
const PAGES: Record<string, { data: { id: string }[]; nextCursor: string | null }> = {
  first: { data: [{ id: "a1" }], nextCursor: "second" },
  second: { data: [{ id: "b2" }], nextCursor: null },
};

/** Stands in for `codex app-server`: a list of two pages. */
function fakeServer() {
  const [stdin, stdout, stderr] = [new PassThrough(), new PassThrough(), new PassThrough()];
  readLines(stdin, (line) => {
    const { id, method, params } = JSON.parse(line);
    asked.push({ method, params });
    const result = method === "thread/list" ? PAGES[params.cursor ?? "first"] : {};
    if (id !== undefined) stdout.write(`${JSON.stringify({ id, result })}\n`);
  });
  return Object.assign(new EventEmitter(), { stdin, stdout, stderr });
}

vi.mock("../../src/main/env/run", async (original) => ({
  ...(await original<typeof import("../../src/main/env/run")>()),
  spawnIn: () => fakeServer(),
}));
const findFolder = vi.hoisted(() => vi.fn());
vi.mock("../../src/main/env/folders", () => ({ makeFolder: async () => undefined, findFolder }));

beforeEach(() => {
  asked.length = 0;
});

it("ends lines only at \\n, however the text is split", () => {
  const text = '{"a":"left\u2028right\u2029\u0085"}\n\n{"b":"привет"}\nrest';
  const bytes = Buffer.from(text);
  for (let cut = 0; cut <= bytes.length; cut++) {
    const stream = new PassThrough();
    const lines: string[] = [];
    readLines(stream, (line) => lines.push(line));
    stream.write(bytes.subarray(0, cut));
    stream.write(bytes.subarray(cut));
    // Reading a stream begins a moment later.
    stream.read();
    expect(lines, `cut at ${cut}`).toEqual(text.split("\n").slice(0, -1));
  }
});

it("reads all pages of the list of a folder", async () => {
  expect((await listThreads("win", "C:\\p")).active.map(({ id }) => id)).toEqual(["a1", "b2"]);
  const lists = asked.filter(({ method, params }) => method === "thread/list" && !params.archived);
  expect(lists.map(({ params }) => params.cursor)).toEqual([undefined, "second"]);
  expect(lists[1].params.cwd).toEqual(["C:\\p", "c:\\p"]);
});

it("knows without Codex whether there are conversations at all", async () => {
  findFolder.mockResolvedValue("gone");
  expect(await hasThreads("win")).toBe(false);
  expect(findFolder.mock.calls.map(([, path]) => path.split("\\").at(-1))).toEqual(["sessions", "archived_sessions"]);
  // If the system does not answer, Codex tells why.
  findFolder.mockResolvedValueOnce("unknown");
  expect(await hasThreads("win")).toBe(true);
  expect(asked).toEqual([]);
});

it("stops the list when nobody waits for it any more", async () => {
  await expect(listThreads("win", undefined, AbortSignal.abort(new Error("stopped")))).rejects.toThrow("stopped");
  expect(asked).toEqual([]);
});

it("finds an old conversation that goes on, and stops there", async () => {
  const lists = () => asked.splice(0).filter(({ method }) => method === "thread/list").length;
  expect(await findThread("win", "C:\\profile", "a")).toMatchObject({ sessionId: "a1" });
  expect(lists()).toBe(1);
  expect(await findThread("win", "C:\\profile", "b")).toMatchObject({ sessionId: "b2" });
  expect(lists()).toBe(2);
  expect(await findThread("win", "C:\\profile", "c")).toBeUndefined();
});
