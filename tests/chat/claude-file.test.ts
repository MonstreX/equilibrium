import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readEnd, searchEdges } from "../../src/main/agents/claude/file";
import { loadFile } from "../../src/main/agents/claude/history";
import type { Loaded } from "../../src/main/chat/past";
import { tasksOf } from "../../src/shared/tasks";
import type { ChatItem } from "../../src/shared/types";

/** The library takes nothing else for the number of a conversation. */
const ID = "11111111-1111-4111-8111-111111111111";

let folder: string;
let file: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ade-file-"));
  file = join(folder, "s.jsonl");
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

const time = (order: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, order)).toISOString();
let order = 0;
const entry = (uuid: string, parentUuid: string | null, more: object) => ({
  ...{ uuid, parentUuid, sessionId: ID, isSidechain: false, timestamp: time(order++) },
  ...more,
});
const asked = (uuid: string, parent: string | null, text: string, more = {}) =>
  entry(uuid, parent, { type: "user", message: { role: "user", content: text }, ...more });
const told = (uuid: string, parent: string, text: string) =>
  entry(uuid, parent, {
    type: "assistant",
    message: { id: uuid, role: "assistant", content: [{ type: "text", text }] },
  });
/** Claude writes much into the file that is no part of the conversation. */
const junk = (size: number) => ({ type: "api-request-blob", data: "x".repeat(size) });
const write = (...entries: object[]) =>
  writeFileSync(file, `${entries.map((one) => JSON.stringify(one)).join("\n")}\n`);
const texts = (items: ChatItem[]) => items.flatMap((item) => ("text" in item ? [item.text] : []));
/** What is shown at first; `first` and `longest` are the sizes of the pieces that are read. */
const load = async (first?: number, longest?: number) => (await loadFile(file, ID, { first, longest })).items;
/** The texts of every part, from the newest to the oldest. */
async function parts(first?: number, longest?: number): Promise<string[][]> {
  const all: string[][] = [];
  let part: Loaded | undefined = await loadFile(file, ID, { first, longest });
  for (; part; part = await part.earlier?.()) all.push(texts(part.items));
  return all;
}
const COMPACTED = "The conversation was compacted to free up context.";

it("knows the words of an error in the file from an answer", async () => {
  const failed = { ...told("a1", "q1", "API Error: 500"), isApiErrorMessage: true, error: "server_error" };
  write(asked("q1", null, "first question"), failed);
  expect((await load()).map(({ type }) => type)).toEqual(["user", "notice"]);
});

describe("a long conversation", () => {
  const compacted = [
    asked("q1", null, "first question"),
    told("a1", "q1", "first answer"),
    entry("c", null, { type: "system", subtype: "compact_boundary", logicalParentUuid: "a1", content: "" }),
    asked("sum", "c", "what has been said", { isCompactSummary: true }),
    told("a2", "sum", "answer after it"),
  ];

  it("is read only from its last compaction", async () => {
    const [q1, a1, c, sum, a2] = compacted;
    write(q1, junk(50_000), a1, c, sum, junk(300), a2);
    const whole = await load();
    expect(texts(whole)).toEqual(["answer after it"]);
    // The first pieces do not even reach the compaction.
    expect(await load(200)).toEqual(whole);
  });

  it.each([
    ["the beginning, by numbers", { preservedMessages: { anchorUuid: "c2", uuids: ["s1", "q2", "a2"] } }],
    ["the beginning, by its ends", { preservedSegment: { anchorUuid: "c2", headUuid: "s1", tailUuid: "a2" } }],
    ["the end, by numbers", { preservedMessages: { anchorUuid: "s2", uuids: ["s1", "q2", "a2"] } }],
    ["the end, by its ends", { preservedSegment: { anchorUuid: "s2", headUuid: "s1", tailUuid: "a2" } }],
  ])("tells the newest summary if an earlier one was kept with %s", async (_, compactMetadata) => {
    const boundary = { type: "system", subtype: "compact_boundary", content: "" };
    write(
      ...[asked("q1", null, "q1"), told("a1", "q1", "a1"), entry("c1", null, boundary)],
      ...[
        asked("s1", "c1", "old summary", { isCompactSummary: true }),
        asked("q2", "s1", "q2"),
        told("a2", "q2", "a2"),
      ],
      entry("c2", null, { ...boundary, compactMetadata }),
      ...[
        asked("s2", "c2", "new summary", { isCompactSummary: true }),
        asked("q3", "s2", "q3"),
        told("a3", "q3", "a3"),
      ],
    );
    expect((await loadFile(file, ID)).summary).toBe("new summary");
  });

  it("knows when everything was said, and when an action began", async () => {
    const block = (uuid: string, parent: string, content: object) =>
      entry(uuid, parent, { type: "assistant", message: { id: uuid, role: "assistant", content: [content] } });
    const result = [{ type: "tool_result", tool_use_id: "t1", content: "fine" }];
    const talk = [
      ...[asked("q1", null, "q1"), block("b1", "q1", { type: "tool_use", id: "t1", name: "Bash", input: {} })],
      entry("r1", "b1", { type: "user", message: { role: "user", content: result } }),
      told("a1", "r1", "a1"),
    ];
    write(...talk);
    const [q1, b1, , a1] = talk.map(({ timestamp }) => Date.parse(timestamp));
    const items = await load();
    expect(items.map(({ at }) => at)).toEqual([q1, b1, a1]);
    expect(items[1]).toMatchObject({ status: "done", result: "fine" });
    // Nobody makes a time up.
    write(...talk.map(({ timestamp: _none, ...rest }) => rest));
    expect((await load()).map(({ at }) => at)).toEqual([undefined, undefined, undefined]);
  });

  it("tells the summary of what was said before, for another agent", async () => {
    write(...compacted);
    expect(await loadFile(file, ID)).toMatchObject({ summary: "what has been said", hasGap: false });
    write(...compacted.slice(0, 2));
    expect((await loadFile(file, ID)).summary).toBeUndefined();
  });

  it("is read further back if the user has returned to what was said before the compaction", async () => {
    write(...compacted, junk(400), asked("q3", "a1", "another way"), told("a3", "q3", "another answer"));
    const whole = await load();
    expect(texts(whole)).toEqual(["first question", "first answer", "another way", "another answer"]);
    expect(await load(200)).toEqual(whole);
  });

  it.each([
    ["each by its number", { preservedMessages: { anchorUuid: "sum", uuids: ["a1", "q2", "k2"] } }],
    ["by the first and the last", { preservedSegment: { anchorUuid: "sum", headUuid: "a1", tailUuid: "k2" } }],
  ])("is read back to the messages that were kept over the compaction, named %s", async (_, compactMetadata) => {
    write(
      ...[asked("q1", null, "first question"), told("a1", "q1", "kept answer"), junk(3000)],
      ...[asked("q2", "a1", "kept question"), told("k2", "q2", "kept too")],
      entry("c", null, { type: "system", subtype: "compact_boundary", content: "", compactMetadata }),
      asked("sum", "c", "what has been said", { isCompactSummary: true }),
      ...[told("a2", "sum", "answer after it"), junk(300)],
    );
    const whole = await load();
    expect(texts(whole)).toEqual(["kept answer", "kept question", "kept too", "answer after it"]);
    // Pieces that begin after the compaction, between it and the kept messages, and between those.
    for (const first of [200, 1100, 1700, 3500]) expect(await load(first)).toEqual(whole);
  });

  it.each([
    ["each by its number", { preservedMessages: { anchorUuid: "c", uuids: ["q1", "a1"] } }],
    ["by the first and the last", { preservedSegment: { anchorUuid: "c", headUuid: "q1", tailUuid: "a1" } }],
  ])(
    "shows everything in its order after a compaction that kept the beginning, named %s",
    async (_, compactMetadata) => {
      const before = [
        ...[asked("q1", null, "q1"), told("a1", "q1", "a1"), asked("q2", "a1", "q2"), told("a2", "q2", "a2")],
        ...[asked("q3", "a2", "q3"), told("a3", "q3", "a3")],
      ];
      const after = [
        entry("c", null, { type: "system", subtype: "compact_boundary", content: "", compactMetadata }),
        asked("sum", "c", "what has been said", { isCompactSummary: true }),
        told("a4", "sum", "a4"),
      ];
      write(...before, junk(500), ...after);
      const all = [["a4"], ["q1", "a1", "q2", "a2", "q3", "a3", COMPACTED]];
      expect(await parts()).toEqual(all);
      expect(await parts(300)).toEqual(all);
      // The summary does not tell what was kept.
      expect(await loadFile(file, ID)).toMatchObject({ summary: "what has been said", hasGap: true });
      // A later compaction of the usual kind, and the same after an earlier one.
      const { uuid } = after[2];
      const again = entry("c2", null, { type: "system", subtype: "compact_boundary", content: "" });
      write(
        ...before,
        ...after,
        again,
        asked("sum2", "c2", "all", { isCompactSummary: true }),
        told("a5", "sum2", "a5"),
      );
      expect(uuid).toBe("a4");
      expect(await parts()).toEqual([["a5"], ["a4", COMPACTED], all[1]]);
      // The user has gone back to a message that was kept: the compaction is on another way.
      write(...before, ...after, asked("q9", "a1", "q9"), told("a9", "q9", "a9"));
      expect(await parts()).toEqual([["q1", "a1", "q9", "a9"]]);
    },
  );

  it("does not tear an answer apart where the reading has to stop", async () => {
    const block = (uuid: string, parent: string, content: object) =>
      entry(uuid, parent, { type: "assistant", message: { id: "M", role: "assistant", content: [content] } });
    const result = [{ type: "tool_result", tool_use_id: "t1", content: "fine" }];
    const answer = [
      ...[asked("q1", null, "first question"), block("b1", "q1", { type: "text", text: "INTRO" })],
      block("b2", "b1", { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }),
      ...[junk(300), entry("r1", "b2", { type: "user", message: { role: "user", content: result } })],
      block("b3", "r1", { type: "text", text: "LATER" }),
    ];
    write(...answer);
    const size = statSync(file).size;
    write(...answer, asked("q2", "b3", "next"), told("a2", "q2", "end"));
    const whole = await load();
    expect(whole.find(({ id }) => id === "t1")).toMatchObject({ status: "done" });
    // One reading holds the whole answer with its question, but not all that follows too.
    for (const longest of [size, size + 100, statSync(file).size - 1]) {
      const found: ChatItem[][] = [];
      let part: Loaded | undefined = await loadFile(file, ID, { first: 200, longest });
      for (; part; part = await part.earlier?.()) found.push(part.items);
      expect(found.map(texts)).toEqual([
        ["next", "end"],
        ["first question", "INTRO", "LATER"],
      ]);
      expect(found.toReversed().flat()).toEqual(whole);
    }
  });

  it("begins later if its beginning is too far away to be read at once", async () => {
    write(asked("q1", null, "first question"), told("a1", "q1", "first answer"), junk(3000), asked("q2", "a1", "next"));
    expect(texts(await load(200, 1000))).toEqual(["next"]);
    // The rest comes when the user wants to see it.
    expect((await parts(200, 1000)).toReversed().flat()).toEqual(["first question", "first answer", "next"]);
    expect(texts(await load(200, 100_000))).toEqual(["first question", "first answer", "next"]);
    // Everything since the compaction is there, so nothing is missing.
    write(junk(3000), ...compacted);
    expect(texts(await load(200, 2000))).toEqual(["answer after it"]);
  });

  it("keeps the list of tasks that was begun before the compaction", async () => {
    const step = (uuid: string, parent: string, name: string, input: object, content: string) => [
      entry(uuid, parent, {
        type: "assistant",
        message: { id: uuid, role: "assistant", content: [{ type: "tool_use", id: `t${uuid}`, name, input }] },
      }),
      entry(`${uuid}r`, uuid, {
        type: "user",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${uuid}`, content }] },
      }),
    ];
    write(
      asked("q1", null, "first question"),
      ...step("m1", "q1", "TaskCreate", { subject: "read" }, "Task #1 created successfully: read"),
      ...step("m2", "m1r", "TaskCreate", { subject: "write" }, "Task #2 created successfully: write"),
      junk(3000),
      entry("c", null, { type: "system", subtype: "compact_boundary", content: "" }),
      asked("sum", "c", "what has been said", { isCompactSummary: true }),
      ...step("u1", "sum", "TaskUpdate", { taskId: "1", status: "completed" }, "Updated task #1 status"),
      ...step("m3", "u1r", "TaskCreate", { subject: "check" }, "Task #3 created successfully: check"),
      told("a2", "m3r", "answer after it"),
    );
    const items = await load();
    expect(texts(items)).toEqual(["answer after it"]);
    const tasks = tasksOf(items).map(({ text, status }) => `${text}: ${status}`);
    expect(tasks).toEqual(["read: completed", "write: pending", "check: pending"]);
  });

  it("goes back over every compaction to its very beginning", async () => {
    const again = [
      entry("d", null, { type: "system", subtype: "compact_boundary", logicalParentUuid: "a2", content: "" }),
      asked("sum2", "d", "what has been said again", { isCompactSummary: true }),
      told("a3", "sum2", "the newest"),
    ];
    write(...compacted.slice(0, 2), junk(3000), ...compacted.slice(2), junk(500), ...again);
    const expected = [["the newest"], ["answer after it", COMPACTED], ["first question", "first answer", COMPACTED]];
    expect(await parts()).toEqual(expected);
    expect(await parts(200)).toEqual(expected);
  });

  it("leaves out the other ways before a compaction, and what was said before the user began again", async () => {
    const [q1, a1] = compacted;
    const other = [asked("x", "a1", "left way"), told("y", "x", "left answer")];
    const next = [asked("q2", "a1", "chosen way"), told("k", "q2", "chosen answer")];
    write(q1, a1, ...other, ...next, ...compacted.slice(2));
    expect(await parts()).toEqual([
      ["answer after it"],
      ["first question", "first answer", "chosen way", "chosen answer", COMPACTED],
    ]);
    write(q1, a1, asked("n", null, "begun again"), told("m", "n", "another answer"));
    expect(await parts()).toEqual([["begun again", "another answer"]]);
  });

  it("does not bring old tasks back with its older parts", async () => {
    const input = { subject: "read" };
    const use = [{ type: "tool_use", id: "t", name: "TaskCreate", input }];
    const result = [{ type: "tool_result", tool_use_id: "t", content: "Task #1 created successfully: read" }];
    write(
      asked("q1", null, "first question"),
      entry("m", "q1", { type: "assistant", message: { id: "m", role: "assistant", content: use } }),
      entry("r", "m", { type: "user", message: { role: "user", content: result } }),
      junk(5000),
      ...compacted.slice(2),
    );
    const { earlier } = await loadFile(file, ID, { first: 1500 });
    const items = (await earlier?.())?.items ?? [];
    expect(texts(items)).toEqual(["first question", COMPACTED]);
    expect(tasksOf(items)).toEqual([]);
  });

  it("is empty if nothing has been said in it", async () => {
    write(junk(1000));
    expect(await load(200)).toEqual([]);
  });
});

describe("the end of a file", () => {
  it("is read in growing pieces of whole lines, also with letters of several bytes", async () => {
    write(...Array.from({ length: 20 }, (_, id) => ({ id, text: "привет" })));
    const pieces: number[][] = [];
    await readEnd(
      file,
      async ({ entries, isLast }) => {
        pieces.push(entries.map((one) => Number((one as { id?: number }).id)));
        return isLast || undefined;
      },
      { first: 45 },
    );
    expect(pieces[0]).toEqual([19]);
    expect(pieces.at(-1)).toHaveLength(20);
    for (const piece of pieces) expect(piece.at(-1)).toBe(19);
  });

  it("is not needed for a title at the start", async () => {
    write({ id: "first" }, junk(400_000), { id: "last" });
    const ids = (entries: object[]) => entries.map((one) => (one as { id?: string }).id).filter(Boolean);
    expect(await searchEdges(file, ({ entries }) => ids(entries))).toEqual(["first", "last"]);
    // What is in the middle is found with larger edges.
    write(junk(300_000), { id: "middle" }, junk(300_000));
    expect(await searchEdges(file, ({ entries }) => ids(entries)[0])).toBe("middle");
    expect(await searchEdges(file, () => undefined)).toBeUndefined();
  });
});
