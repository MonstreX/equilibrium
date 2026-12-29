import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveSession, getSessionInfo, unarchiveSession } from "@anthropic-ai/claude-agent-sdk";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadClaude } from "../../src/main/agents/claude/history";
import { claudeSessions } from "../../src/main/agents/claude/sessions";
import { setLanguage } from "../../src/shared/texts";

const SHOP = "11111111-1111-4111-8111-111111111111";
const OLD = "22222222-2222-4222-8222-222222222222";
const { list, rename, archive, remove } = claudeSessions;

/** One for all tests: the app asks for the folder of the user only once. */
const home = mkdtempSync(join(tmpdir(), "ade-sessions-"));
afterAll(() => rmSync(home, { recursive: true }));
beforeEach(() => {
  setLanguage("en");
  vi.stubEnv("USERPROFILE", home);
  // The library must look into the same place, never into the profile of the user.
  vi.stubEnv("CLAUDE_CONFIG_DIR", join(home, ".claude"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(join(home, ".claude"), { recursive: true });
});

const placeOf = (key: string, sessionId: string) => join(home, ".claude", "projects", key, `${sessionId}.jsonl`);
function save(key: string, sessionId: string, folder: string, text: string, at: string): string {
  const common = { sessionId, cwd: folder, gitBranch: "main", isSidechain: false, timestamp: at };
  const lines = [
    { ...common, type: "user", uuid: "u", parentUuid: null, message: { role: "user", content: text } },
    {
      ...common,
      type: "assistant",
      uuid: "a",
      parentUuid: "u",
      message: { role: "assistant", model: "m-1", content: [] },
    },
    { ...common, type: "assistant", uuid: "b", parentUuid: "a", message: { model: "<synthetic>", content: [] } },
  ];
  const file = placeOf(key, sessionId);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  utimesSync(file, new Date(at), new Date(at));
  return file;
}
const shop = () => save("C--shop", SHOP, "C:\\shop", "build it", "2026-03-02T10:00:00.000Z");

it("lists the conversations of all folders with what is known of them", async () => {
  const file = shop();
  save("C--old", OLD, "C:\\old", "long ago", "2026-01-01T10:00:00.000Z");
  // Files of others do no harm.
  writeFileSync(join(home, ".claude", "projects", "note.txt"), "");
  expect((await list("win")).map(({ title }) => title)).toEqual(["build it", "long ago"]);
  expect((await list("win"))[0]).toEqual({
    ...{
      env: "win",
      provider: "claude",
      sessionId: SHOP,
      title: "build it",
      folder: "C:\\shop",
      place: "C--shop",
      isArchived: false,
    },
    ...{ updatedAt: Date.parse("2026-03-02T10:00:00.000Z"), createdAt: Date.parse("2026-03-02T10:00:00.000Z") },
    ...{ branch: "main", model: "m-1", size: statSync(file).size },
    file: { path: file, size: statSync(file).size, changed: statSync(file).mtimeMs },
  });
  expect((await list("win", "C:\\old")).map(({ title }) => title)).toEqual(["long ago"]);
  expect(await list("win", "C:\\none")).toEqual([]);
});

it("renames a conversation as Claude Code does, and it keeps its place in the list", async () => {
  const file = shop();
  const before = statSync(file).mtimeMs;
  await rename("win", SHOP, "The shop");
  expect(await getSessionInfo(SHOP)).toMatchObject({ customTitle: "The shop" });
  expect((await list("win"))[0].title).toBe("The shop");
  expect(statSync(file).mtimeMs).toBe(before);
  await expect(rename("win", OLD, "x")).rejects.toThrow("not there any more");
});

it("has the same archive as Claude Code, until the user writes again", async () => {
  const file = shop();
  const isArchived = async () => (await list("win"))[0].isArchived;
  await archive("win", SHOP, true);
  expect(await getSessionInfo(SHOP)).toMatchObject({ archived: true });
  expect(await isArchived()).toBe(true);
  await archive("win", SHOP, false);
  expect(await getSessionInfo(SHOP)).toMatchObject({ archived: false });
  expect(await isArchived()).toBe(false);
  await archiveSession(SHOP);
  expect(await isArchived()).toBe(true);
  await unarchiveSession(SHOP);
  expect(await isArchived()).toBe(false);

  await archive("win", SHOP, true);
  const later = new Date(Date.now() + 60_000).toISOString();
  const say = (content: unknown) => {
    const entry = { type: "user", uuid: "c", parentUuid: "b", sessionId: SHOP, timestamp: later };
    const line = JSON.stringify({ ...entry, message: { role: "user", content } });
    writeFileSync(file, `${readFileSync(file, "utf8")}${line}\n`);
  };
  // The result of an action is no message of the user.
  say([{ type: "tool_result", tool_use_id: "t", content: "" }]);
  expect(await isArchived()).toBe(true);
  say("go on");
  expect(await isArchived()).toBe(false);
});

it("deletes the file with the folder of the conversation and nothing else", async () => {
  const file = shop();
  const other = save("C--shop", OLD, "C:\\shop", "stays", "2026-01-01T10:00:00.000Z");
  mkdirSync(join(file.slice(0, -".jsonl".length), "subagents"), { recursive: true });
  await remove("win", SHOP);
  expect(existsSync(file) || existsSync(file.slice(0, -".jsonl".length))).toBe(false);
  expect(existsSync(other)).toBe(true);
  expect(await getSessionInfo(SHOP)).toBeUndefined();
  await expect(remove("win", SHOP)).rejects.toThrow("not there any more");
});

it("agrees with Claude Code on what takes a conversation out of the archive", async () => {
  const file = shop();
  const clean = readFileSync(file, "utf8");
  await archive("win", SHOP, true);
  const timestamp = new Date(Date.now() + 60_000).toISOString();
  const user = (content: unknown, more = {}) => ({ type: "user", message: { role: "user", content }, ...more });
  const queued = (more = {}) => ({
    ...{ type: "attachment", attachment: { type: "queued_command", prompt: "and this", ...more } },
  });
  const cases: [entry: object, isArchived: boolean][] = [
    [user("go on"), false],
    [user("go on", { origin: { kind: "human" } }), false],
    [user([{ type: "image", source: {} }]), false],
    [user("<command-message>review</command-message>\n<command-name>/review</command-name>"), false],
    [user("<bash-input>ls</bash-input>"), false],
    [queued(), false],
    [queued({ commandMode: "task-notification" }), true],
    [queued({ isMeta: true }), true],
    [user("The story so far", { isCompactSummary: true }), true],
    [user("a note", { isMeta: true }), true],
    [user("of a subagent", { isSidechain: true }), true],
    [user("done", { origin: { kind: "task-notification" } }), true],
    [user("<command-name>/exit</command-name>\n<command-message>exit</command-message>"), true],
    [user("<command-name>/exit</command-name>", { origin: { kind: "human" } }), true],
    [user("<local-command-stdout>Bye</local-command-stdout>"), true],
    [user("<task-notification>done</task-notification>"), true],
    [user("[Request interrupted by user]"), true],
    [user("from a timer", { scheduledTaskId: "t" }), true],
    [user("from a timer", { wakeupSource: "cron" }), true],
    [user("not typed", { textNotTyped: true }), true],
    [user("handed", { handedOff: true }), true],
    [user("skips", { queueSkipAttachments: true }), true],
    [user("kept", { persist: true }), true],
    [user("of an agent", { turnOrigin: "agent" }), true],
    [user("of a program", { turnOrigin: "sdk" }), false],
    [user([{ type: "tool_result", tool_use_id: "t", content: "" }]), true],
  ];
  for (const [entry, isArchived] of cases) {
    const line = JSON.stringify({ uuid: "c", parentUuid: "b", sessionId: SHOP, timestamp, ...entry });
    writeFileSync(file, `${clean}${line}\n`);
    expect((await getSessionInfo(SHOP))?.archived, `Claude Code: ${line}`).toBe(isArchived);
    expect((await list("win"))[0].isArchived, line).toBe(isArchived);
  }
  // In a long file both look only at its edges.
  const said = JSON.stringify({ uuid: "c", parentUuid: "b", sessionId: SHOP, timestamp, ...user("go on") });
  const filler = (size: number) => `${JSON.stringify({ type: "system", text: "x".repeat(size) })}\n`;
  const reaching = { type: "attachment", attachment: { type: "file", content: "x".repeat(200_000) } };
  writeFileSync(file, `${clean}${said}\n${JSON.stringify(reaching)}\n${filler(100_000)}`);
  expect((await getSessionInfo(SHOP))?.archived).toBe(false);
  expect((await list("win"))[0].isArchived).toBe(false);
  for (const [after, isArchived] of [
    [100_000, true],
    [30_000, false],
  ] as const) {
    writeFileSync(file, `${clean}${filler(300_000)}${said}\n${filler(after)}`);
    expect((await getSessionInfo(SHOP))?.archived, `Claude Code: ${after}`).toBe(isArchived);
    expect((await list("win"))[0].isArchived, String(after)).toBe(isArchived);
  }
});

it("shows the name that Claude Code keeps beside the file, until there is a newer one", async () => {
  const file = shop();
  const beside = file.slice(0, -".jsonl".length);
  mkdirSync(beside);
  writeFileSync(join(beside, "custom-title.json"), JSON.stringify({ customTitle: "Beside" }));
  const names = async () => [(await list("win"))[0].title, (await getSessionInfo(SHOP))?.customTitle];
  expect(await names()).toEqual(["Beside", "Beside"]);
  await rename("win", SHOP, "Newer");
  expect(await names()).toEqual(["Newer", "Newer"]);
  // An empty name is none.
  rmSync(beside, { recursive: true });
  writeFileSync(
    file,
    `${readFileSync(file, "utf8")}${JSON.stringify({ type: "custom-title", customTitle: "", sessionId: SHOP })}\n`,
  );
  expect((await list("win"))[0].title).toBe("build it");
});

it("tells the copies of a conversation apart, and deletes only the chosen one", async () => {
  const old = save("C--a-old", SHOP, "C:\\a", "the old copy", "2026-01-01T10:00:00.000Z");
  const moved = save("C--b-new", SHOP, "C:\\a", "the new copy", "2026-03-02T10:00:00.000Z");
  const seen = async () => (await list("win")).map(({ place, title, isArchived }) => [place, title, isArchived]);
  expect(await seen()).toEqual([
    ["C--b-new", "the new copy", false],
    ["C--a-old", "the old copy", false],
  ]);
  const loaded = async (place?: string) => (await loadClaude("win", "C:\\a-old", SHOP, undefined, place))?.items[0];
  expect(await loaded("C--b-new")).toMatchObject({ text: "the new copy" });
  expect(await loaded()).toMatchObject({ text: "the old copy" });
  expect(await loaded("C--none")).toBeUndefined();
  // An agent goes on with the copy of its own folder.
  await claudeSessions.check?.("win", SHOP, "C--a-old", "C:\\a-old");
  await expect(claudeSessions.check?.("win", SHOP, "C--b-new", "C:\\a-old")).rejects.toThrow("several copies");
  // In a third folder it would not know which one to take.
  await expect(claudeSessions.check?.("win", SHOP, "C--b-new", "C:\\somewhere")).rejects.toThrow("several copies");
  // The name and the archive are those of the conversation, whichever copy Claude Code looks at.
  await rename("win", SHOP, "The shop");
  await archive("win", SHOP, true);
  expect(await seen()).toEqual([
    ["C--b-new", "The shop", true],
    ["C--a-old", "The shop", true],
  ]);
  expect(await getSessionInfo(SHOP)).toMatchObject({ customTitle: "The shop", archived: true });
  await remove("win", SHOP, "C--a-old");
  await claudeSessions.check?.("win", SHOP, "C--b-new", "C:\\somewhere");
  expect([existsSync(old), existsSync(moved)]).toEqual([false, true]);
  await expect(remove("win", SHOP, "C--a-old")).rejects.toThrow("not there any more");
  expect(existsSync(moved)).toBe(true);
});

it("finds a conversation also if its project has moved", async () => {
  shop();
  expect((await loadClaude("win", "C:\\moved", SHOP))?.items).toMatchObject([{ type: "user", text: "build it" }]);
  expect(await loadClaude("win", "C:\\moved", OLD)).toBeNull();
});

it("takes a folder and a link to it for one", async () => {
  const file = shop();
  symlinkSync(join(file, ".."), placeOf("C--link", "x").slice(0, -"/x.jsonl".length), "junction");
  expect((await list("win")).map(({ place }) => place)).toEqual(["C--shop"]);
  const before = readFileSync(file, "utf8").split("\n").length;
  await rename("win", SHOP, "The shop");
  expect(readFileSync(file, "utf8").split("\n").length).toBe(before + 1);
});

it("keeps a new name apart from a line that was not finished", async () => {
  const file = shop();
  const whole = readFileSync(file, "utf8");
  for (const cut of [whole.slice(0, -1), `${whole}{"type":"user","mess`]) {
    writeFileSync(file, cut);
    await rename("win", SHOP, "New name");
    expect((await list("win"))[0].title).toBe("New name");
    expect(readFileSync(file, "utf8").startsWith(`${cut}\n{"type":"custom-title"`)).toBe(true);
  }
});
