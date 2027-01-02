import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PermissionUpdate, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it, vi } from "vitest";
import { describeAlways, describeAsk } from "../../src/main/agents/claude/chat";
import { readMessages } from "../../src/main/agents/claude/history";
import { ClaudeReader } from "../../src/main/agents/claude/reader";
import { claudeSessions } from "../../src/main/agents/claude/sessions";
import { claudeProjectKey } from "../../src/main/env/paths";
import { mergeItem } from "../../src/shared/chat";
import type { ChatItem } from "../../src/shared/types";

const message = (value: object) => ({ parent_tool_use_id: null, uuid: "u", session_id: "s", ...value }) as never;
const answer = (id: string, content: object[], more = {}): SDKMessage =>
  message({ type: "assistant", message: { id, content }, ...more });
const user = (uuid: string, content: unknown, more = {}): SDKMessage =>
  message({ type: "user", uuid, message: { role: "user", content }, ...more });
const part = (event: object): SDKMessage => message({ type: "stream_event", event });
const tool = (id: string, name = "Bash", input = {}) => ({ type: "tool_use", id, name, input });

describe("mergeItem", () => {
  const text = (id: string): ChatItem => ({ id, type: "text", text: id });
  const mine = (id: string, queued: boolean): ChatItem => ({ id, type: "user", text: id, queued });

  it("replaces an item in its place", () => {
    const changed: ChatItem = { id: "a", type: "text", text: "changed" };
    expect(mergeItem([text("a"), text("b")], changed)).toEqual([changed, text("b")]);
  });

  it("keeps waiting messages at the end and moves a taken one to where the conversation is", () => {
    let items = [text("a"), mine("q1", true), mine("q2", true)];
    items = mergeItem(items, text("b"));
    expect(items.map(({ id }) => id)).toEqual(["a", "b", "q1", "q2"]);
    items = mergeItem(items, mine("q2", false));
    expect(items.map(({ id }) => id)).toEqual(["a", "b", "q2", "q1"]);
  });
});

describe("ClaudeReader", () => {
  it("grows a text and replaces it with the finished one", () => {
    const reader = new ClaudeReader();
    const delta = (text: string) =>
      reader.read(part({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }));
    reader.read(part({ type: "message_start", message: { id: "m" } }));
    delta("he");
    expect(delta("llo")).toEqual([{ id: "m:0", type: "text", text: "hello", streaming: true }]);
    expect(reader.read(answer("m", [{ type: "text", text: "hello!" }]))).toEqual([
      { id: "m:0", type: "text", text: "hello!" },
    ]);
    expect(reader.finish()).toEqual([]);
  });

  it("numbers the blocks of an answer that come one by one", () => {
    const reader = new ClaudeReader();
    reader.read(answer("m", [{ type: "thinking", thinking: "hm" }]));
    expect(reader.read(answer("m", [{ type: "text", text: "so" }]))).toMatchObject([{ id: "m:1", type: "text" }]);
  });

  it("shows what is told between two actions as a text, though it comes as a thought", () => {
    const reader = new ClaudeReader();
    const typesOf = (id: string, ...blocks: object[]) =>
      blocks.flatMap((block) => reader.read(answer(id, [block])).map(({ type }) => type));
    const thought = (thinking: string) => ({ type: "thinking", thinking });
    expect(typesOf("a", thought("I'm weighing two ways."), thought("The first test passes."), tool("t1"))).toEqual([
      "thinking",
      "text",
      "tool",
    ]);
    // The thoughts before it may be kept back.
    expect(typesOf("b", thought(""), thought("The second one, too."))).toEqual(["text"]);
    // Alone it is known by its language, whatever names and code stand in it.
    expect(typesOf("c", thought("Исправил `src/main/agents/claude/reader.ts`, проверяю."))).toEqual(["text"]);
    expect(typesOf("d", thought("The user wrote «да», so I'm going ahead."))).toEqual(["thinking"]);
  });

  it("knows such a text already while it comes", () => {
    const reader = new ClaudeReader();
    const thinks = (index: number, thinking: string) => {
      reader.read(part({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "" } }));
      return reader.read(part({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking } }));
    };
    reader.read(part({ type: "message_start", message: { id: "m" } }));
    expect(thinks(0, "I'm weighing")).toMatchObject([{ id: "m:0", type: "thinking" }]);
    expect(thinks(1, "All tests pass.")).toMatchObject([{ id: "m:1", type: "text", streaming: true }]);
    expect(reader.finish()).toMatchObject([
      { id: "m:0", type: "thinking" },
      { id: "m:1", type: "text" },
    ]);
  });

  it("follows a tool from its start to its result", () => {
    const reader = new ClaudeReader();
    expect(reader.read(answer("m", [tool("t", "Bash", { command: "ls" })]))).toMatchObject([
      { id: "t", type: "tool", status: "running", input: { command: "ls" } },
    ]);
    const result = (is_error: boolean) =>
      reader.read(
        user("r", [{ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text: "a" }], is_error }]),
      );
    expect(result(false)).toMatchObject([{ id: "t", status: "done", result: "a" }]);
    expect(result(true)).toMatchObject([{ id: "t", status: "error" }]);
  });

  it("marks what was running as stopped when the turn ends", () => {
    const reader = new ClaudeReader();
    reader.read(answer("m", [tool("t")]));
    expect(reader.finish()).toMatchObject([{ id: "t", status: "error" }]);
    expect(reader.finish()).toEqual([]);
  });

  it("shows the tools of a subagent under it, but not its texts", () => {
    const reader = new ClaudeReader();
    const inner = answer("m2", [{ type: "text", text: "inside" }, tool("t2")], { parent_tool_use_id: "t" });
    expect(reader.read(inner)).toMatchObject([{ id: "t2", parentId: "t" }]);
  });

  it("tells about a reached limit once and with its time", () => {
    const reader = new ClaudeReader();
    const event = (status: string) => message({ type: "rate_limit_event", rate_limit_info: { status, resetsAt: 100 } });
    expect(reader.read(event("allowed_warning"))).toEqual([]);
    const limit = { id: "limit:u", type: "limit", resetsAt: 100_000 };
    expect(reader.read(event("rejected"))).toEqual([limit]);
    expect(reader.read(answer("m", [], { error: "rate_limit", uuid: "u2" }))).toEqual([limit]);
    // The same limit is reached again by the next question, and its card stands under that question.
    reader.read(message({ type: "result" }));
    const again = { ...limit, id: "limit:u3" };
    expect(reader.read(answer("m2", [], { error: "rate_limit", uuid: "u3" }))).toEqual([again]);
  });

  it("tells that the login is missing", () => {
    const words = "Invalid API key · Please run /login";
    const told = answer("m", [{ type: "text", text: words }], { error: "authentication_failed" });
    expect(new ClaudeReader().read(told)).toEqual([
      { id: "m:0", type: "notice", level: "error", text: words, needs: "login" },
    ]);
  });

  it("does not take the words of an error for an answer of the model", () => {
    const told = (error: string) => new ClaudeReader().read(answer("m", [{ type: "text", text: "Oh" }], { error }));
    expect(told("server_error")).toEqual([{ id: "m:0", type: "notice", level: "error", text: "Oh" }]);
    expect(told("max_output_tokens")).toMatchObject([{ type: "text", text: "Oh" }]);
  });

  it("does not repeat a message the window has already shown", () => {
    expect(new ClaudeReader().read(user("u1", "hello"))).toEqual([]);
  });
});

describe("a saved conversation", () => {
  it("shows what the user has typed and leaves out what Claude Code has added", () => {
    const items = readMessages([
      user("1", "hello"),
      user("2", "<command-name>/review</command-name><command-args>now</command-args>"),
      user("3", "<local-command-stdout>done</local-command-stdout>"),
      user("4", "<system-reminder>x</system-reminder>"),
      user("5", "[Request interrupted by user]"),
      user("6", "skill text", { isSynthetic: true }),
    ]);
    expect(items).toEqual([
      { id: "1", type: "user", text: "hello" },
      { id: "2", type: "user", text: "/review now" },
      { id: "3", type: "notice", level: "info", text: "done" },
      { id: "5", type: "notice", level: "info", text: "Stopped." },
    ]);
  });

  it("leaves out what Claude Code answers itself after a crash, but no other words of it", () => {
    const own = (id: string, text: string, model = "<synthetic>"): SDKMessage =>
      message({ type: "assistant", message: { id, model, content: [{ type: "text", text }] } });
    const items = readMessages([
      user("1", "count"),
      own("a", "No response requested."),
      own("b", "Nothing to compact."),
      own("c", "No response requested.", "claude-x"),
    ]);
    expect(items.map(({ id }) => id)).toEqual(["1", "b:0", "c:0"]);
  });

  it("restores a question with its answers", () => {
    const questions = [{ question: "Which colour?", header: "Colour", options: [], multiSelect: false }];
    const items = readMessages([
      answer("m", [tool("q", "AskUserQuestion", { questions })]),
      user("r", [{ type: "tool_result", tool_use_id: "q", content: 'Answers: "Which colour?"="Blue"' }]),
    ]);
    expect(items).toEqual([{ id: "q", type: "question", questions, answers: { "Which colour?": "Blue" } }]);
  });

  it("restores questions and answers with quotation marks in them", () => {
    const questions = ['Use "foo" here?', "Which?"].map((question) => ({
      ...{ question, header: "", options: [], multiSelect: false },
    }));
    const content = `Answered: "${questions[0].question}"="the "big" one", "Which?"="B". You can go on.`;
    const [item] = readMessages([
      answer("m", [tool("q", "AskUserQuestion", { questions })]),
      user("r", [{ type: "tool_result", tool_use_id: "q", content }]),
    ]);
    expect(item).toMatchObject({ answers: { 'Use "foo" here?': 'the "big" one', "Which?": "B" } });
  });

  it("keeps the time a question was asked at when it is answered", () => {
    const questions = [{ question: "Which?", header: "", options: [], multiSelect: false }];
    const reader = new ClaudeReader();
    const at = (hour: number) => ({ timestamp: new Date(Date.UTC(2026, 2, 2, hour)).toISOString() });
    reader.read(answer("m", [tool("q", "AskUserQuestion", { questions })], at(8)));
    reader.answered({ id: "q", type: "question", questions, answers: { "Which?": "B" } });
    const [item] = reader.read(user("u", [{ type: "tool_result", tool_use_id: "q", content: "B" }], at(9)));
    expect(item).toMatchObject({ answers: { "Which?": "B" }, at: Date.UTC(2026, 2, 2, 8) });
  });

  it("closes a question nobody waits for any more", () => {
    const questions = [{ question: "Which?", header: "", options: [], multiSelect: false }];
    const items = readMessages([answer("m", [tool("q", "AskUserQuestion", { questions })])]);
    expect(items).toEqual([{ id: "q", type: "question", questions, answers: {} }]);
  });

  it("shows the pictures the user has sent, also without a text", () => {
    const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } };
    const images = [{ mediaType: "image/png", base64: "AAAA" }];
    expect(readMessages([user("1", [picture]), user("2", [picture, { type: "text", text: "what?" }])])).toEqual([
      { id: "1", type: "user", text: "", images },
      { id: "2", type: "user", text: "what?", images },
    ]);
  });

  it("is read as a whole, however long it is", () => {
    const items = readMessages(Array.from({ length: 2000 }, (_, index) => user(`u${index}`, "x")));
    expect(items).toHaveLength(2000);
    expect(items[0]).toMatchObject({ id: "u0" });
  });

  it("shows a limit that was reached twice at both places", () => {
    const limit = (uuid: string) => answer(uuid, [], { error: "rate_limit", uuid });
    const items = readMessages([user("q1", "one"), limit("l1"), user("q2", "two"), limit("l2")]);
    expect(items.map(({ id }) => id)).toEqual(["q1", "limit:l1", "q2", "limit:l2"]);
  });

  it("is listed also if its first message is longer than the part that is read", async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "ade-list-")));
    vi.stubEnv("USERPROFILE", home);
    const folder = join(home, ".claude", "projects", claudeProjectKey(home));
    mkdirSync(folder, { recursive: true });
    const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(300_000) } };
    const line = (type: string, content: unknown) =>
      JSON.stringify({ type, uuid: type, sessionId: "s", message: { role: type, content } });
    const lines = [line("user", [picture, { type: "text", text: "what is this" }]), line("assistant", "a cat")];
    writeFileSync(join(folder, "s.jsonl"), lines.join("\n"));
    const found = await claudeSessions.list("win", home);
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
    expect(found).toMatchObject([{ sessionId: "s", title: "what is this" }]);
  });
});

describe("the choice to allow something always", () => {
  const rule: Omit<Extract<PermissionUpdate, { type: "addRules" }>, "destination"> = {
    type: "addRules",
    behavior: "allow",
    rules: [{ toolName: "Bash", ruleContent: "npm test" }],
  };

  it("says what is allowed and for how long", () => {
    expect(describeAlways([{ ...rule, destination: "localSettings" }])).toBe("Bash(npm test) — always in this project");
    const edits = { type: "setMode", mode: "acceptEdits", destination: "session" } as const;
    expect(describeAlways([edits])).toBe("all file edits — in this conversation");
  });

  it("is not offered if the agent does not want it, and the reason is told", () => {
    const suggestions = [{ ...rule, destination: "session" } as const];
    const ask = { toolUseID: "t", decisionReason: "why", blockedPath: "C:\\x", suggestions };
    const offered = describeAsk("Bash", { command: "ls" }, ask);
    expect(offered).toMatchObject({ suggestions, item: { always: "Bash(npm test) — in this conversation" } });
    expect(offered.item).toMatchObject({ reason: "why\nPath outside of the allowed folders: C:\\x" });
    const single = describeAsk("Bash", { command: "ls" }, { ...ask, suppressAlwaysAllowRule: true });
    expect(single.suggestions).toEqual([]);
    expect(single.item).toMatchObject({ always: undefined });
  });

  it("is not offered if a part of it cannot be named", () => {
    expect(describeAlways([])).toBeUndefined();
    const mode = { type: "setMode", mode: "bypassPermissions", destination: "session" } as const;
    expect(describeAlways([{ ...rule, destination: "session" }, mode])).toBeUndefined();
  });
});
