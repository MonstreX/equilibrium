import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { ClaudeBackground } from "../../src/main/agents/claude/background";
import { ClaudeReader } from "../../src/main/agents/claude/reader";
import { CodexBackground } from "../../src/main/agents/codex/background";
import { type CodexItem, CodexReader } from "../../src/main/agents/codex/reader";
import type { Params } from "../../src/main/agents/rpc";
import { tabStateOf } from "../../src/main/chat/tab-state";
import type { BackgroundWork, ChatInfo, ChatItem } from "../../src/shared/types";

/** What is shown after all messages so far. */
let shown: BackgroundWork[] = [];
const names = () => shown.map(({ kind, text }) => `${kind}: ${text}`);

beforeEach(() => {
  shown = [];
});

describe("Claude", () => {
  let background: ClaudeBackground;
  const tell = (subtype: string, more: object = {}) => {
    const message = { type: "system", subtype, uuid: "u", session_id: "s", ...more };
    shown = background.read(message as unknown as SDKMessage) ?? shown;
  };
  const start = (task_id: string, task_type: string, description: string, more: object = {}) =>
    tell("task_started", { task_id, task_type, description, ...more });
  const end = (task_id: string, more: object = {}) =>
    tell("task_notification", { task_id, status: "completed", output_file: "", summary: "", ...more });
  const endAnswer = () => {
    shown = background.read({ type: "result", subtype: "success" } as unknown as SDKMessage) ?? shown;
  };
  beforeEach(() => {
    background = new ClaudeBackground();
  });

  it("shows subagents at once and commands when the answer does not wait for them", () => {
    start("a", "local_agent", "look", { is_backgrounded: false });
    start("b", "local_bash", "npm test", { is_backgrounded: false });
    expect(names()).toEqual(["agent: look"]);
    tell("task_updated", { task_id: "b", patch: { is_backgrounded: true } });
    start("w", "local_workflow", "steps", { workflow_name: "spec" });
    expect(names()).toEqual(["agent: look", "command: npm test", "other: spec: steps"]);
    // The answer had waited for the subagent, so it is over.
    endAnswer();
    expect(names()).toEqual(["command: npm test", "other: spec: steps"]);
    end("b");
    tell("task_updated", { task_id: "w", patch: { status: "killed" } });
    expect(shown).toEqual([]);
  });

  it("tells the last action and the tokens", () => {
    start("a", "local_agent", "look");
    const usage = { total_tokens: 500, tool_uses: 1, duration_ms: 10 };
    tell("task_progress", { task_id: "a", description: "", usage, last_tool_name: "Read" });
    expect(shown).toMatchObject([{ id: "a", tokens: 500, tool: "Read" }]);
    expect(shown[0]).not.toHaveProperty("apart");
  });

  it("believes the whole list, and leaves out what is no work", () => {
    start("a", "local_agent", "look", { ambient: true });
    start("b", "local_bash", "npm run dev");
    start("c", "local_agent", "waits", { is_backgrounded: false });
    const task = (task_id: string, more: object = {}) => ({
      ...{ task_id, task_type: "local_bash", description: task_id, ...more },
    });
    tell("background_tasks_changed", { tasks: [task("x"), task("y", { ambient: true })] });
    expect(names()).toEqual(["agent: waits", "command: x"]);
    tell("background_tasks_changed", { tasks: [] });
    expect(names()).toEqual(["agent: waits"]);
  });

  it("keeps out what was refused at its start, also when a list names it", () => {
    start("k", "local_bash", "hidden", { skip_transcript: true });
    tell("background_tasks_changed", { tasks: [{ task_id: "k", task_type: "local_bash", description: "hidden" }] });
    expect(shown).toEqual([]);
  });

  it("keeps the subagent that a subagent in the background waits for, as long as that one goes on", () => {
    start("p", "local_agent", "parent");
    start("n", "local_agent", "nested", { is_backgrounded: false, parent_task_id: "p" });
    start("m", "local_agent", "deeper", { is_backgrounded: false, parent_task_id: "n" });
    start("f", "local_agent", "waited for", { is_backgrounded: false });
    start("g", "local_agent", "with it", { is_backgrounded: false, parent_task_id: "f" });
    endAnswer();
    expect(names()).toEqual(["agent: parent", "agent: nested", "agent: deeper"]);
    end("p");
    expect(shown).toEqual([]);
  });

  it("does not take a late word about an earlier run for the end of this one", () => {
    start("a", "local_agent", "look", { run_id: "2" });
    end("a", { run_id: "1" });
    expect(names()).toEqual(["agent: look"]);
    end("a", { run_id: "2" });
    expect(shown).toEqual([]);
  });

  it("leaves the actions of a subagent open that the answer has not waited for", () => {
    const reader = new ClaudeReader();
    const message = (value: object) => ({ uuid: "u", session_id: "s", parent_tool_use_id: null, ...value }) as never;
    const act = (id: string, parent_tool_use_id: string | null) =>
      reader.read(
        message({
          ...{ type: "assistant", parent_tool_use_id },
          message: { id: `m${id}`, content: [{ type: "tool_use", id, name: "Bash", input: {} }] },
        }),
      );
    act("apart", null);
    const content = [{ type: "tool_result", tool_use_id: "apart", content: "goes on" }];
    reader.read(message({ type: "user", message: { role: "user", content } }));
    act("inside", "apart");
    act("waited", null);
    expect(reader.read(message({ type: "result" }))).toMatchObject([{ id: "waited", status: "error" }]);
    // The subagent is stopped in the middle of its action.
    const end = { type: "system", subtype: "task_notification", task_id: "a", status: "stopped" };
    expect(reader.read(message({ ...end, tool_use_id: "other" }))).toEqual([]);
    expect(reader.read(message({ ...end, tool_use_id: "apart" }))).toMatchObject([{ id: "inside", status: "error" }]);
    act("late", "apart");
    expect(reader.finish()).toMatchObject([{ id: "late", status: "error" }]);
  });
});

describe("Codex", () => {
  let background: CodexBackground;
  let reader: CodexReader;
  let items: ChatItem[];
  /** Commands Codex says are still there. */
  let live: { itemId: string; processId: string }[];
  const request = vi.fn(async (method: string, _params: Params) =>
    method.endsWith("/list") ? { data: live } : {},
  ) as Mock & (<T>() => Promise<T>);
  const tell = (threadId: string, method: string, more: object = {}, action?: ChatItem) =>
    background.read(method, { threadId, ...more }, "main", action);
  const command = (status = "inProgress"): CodexItem => ({
    ...{ id: "c", type: "commandExecution", command: "npm run dev", status },
  });
  const endAnswer = () => {
    items.push(...reader.finish({ id: "turn", status: "completed" }, { goesOn: true }));
    tell("main", "turn/completed", { turn: { id: "turn" } });
    return background.endTurn("main");
  };
  beforeEach(() => {
    items = [];
    live = [];
    request.mockClear();
    reader = new CodexReader();
    background = new CodexBackground(reader, request, {
      item: (item) => items.push(item),
      info: (info) => (shown = info.background ?? shown),
    });
  });

  it("shows a command as soon as Codex goes on without it, until its end", async () => {
    reader.item(command(), true);
    tell("main", "item/started", { item: command() });
    expect(shown).toEqual([]);
    live = [{ itemId: "c", processId: "7" }];
    tell("main", "item/started", { item: { id: "t", type: "agentMessage" } });
    await vi.waitFor(() => expect(names()).toEqual(["command: npm run dev"]));
    await endAnswer();
    expect(names()).toEqual(["command: npm run dev"]);
    // It has not failed.
    expect(items).toEqual([]);
    await background.stop(shown[0].id);
    const params = { threadId: "main", processId: "7" };
    expect(request).toHaveBeenLastCalledWith("thread/backgroundTerminals/terminate", params);
    tell("main", "item/completed", { item: command("completed") });
    expect(shown).toEqual([]);
    expect(reader.item(command("completed"))).toMatchObject({ id: "c", status: "done" });
  });

  it.each([
    ["Codex does not know the command any more", async () => ({ data: [] })],
    ["an older Codex cannot tell", async () => Promise.reject(new Error("unknown method"))],
  ])("marks a command without an end as failed if %s", async (_name, answer) => {
    request.mockImplementationOnce(answer);
    reader.item(command(), true);
    tell("main", "item/started", { item: command() });
    await endAnswer();
    expect(items).toMatchObject([{ id: "c", status: "error" }]);
    expect(shown).toEqual([]);
  });

  it("reads all pages of the list of living commands", async () => {
    for (const id of ["c", "d"]) {
      reader.item({ ...command(), id }, true);
      tell("main", "item/started", { item: { ...command(), id } });
    }
    request.mockImplementationOnce(async () => ({ data: [{ itemId: "c", processId: "7" }], nextCursor: "next" }));
    live = [{ itemId: "d", processId: "8" }];
    await endAnswer();
    expect(request).toHaveBeenLastCalledWith("thread/backgroundTerminals/list", { threadId: "main", cursor: "next" });
    expect(shown).toHaveLength(2);
    expect(items).toEqual([]);
  });

  it("says so if a command could not be stopped, and forgets one that had ended", async () => {
    reader.item(command(), true);
    tell("main", "item/started", { item: command() });
    live = [{ itemId: "c", processId: "7" }];
    await endAnswer();
    request.mockImplementationOnce(async () => ({ terminated: false }));
    await expect(background.stop(shown[0].id)).rejects.toThrow("could not stop");
    expect(shown).toHaveLength(1);
    expect(items).toEqual([]);
    live = [];
    request.mockImplementationOnce(async () => ({ terminated: false }));
    await background.stop(shown[0].id);
    expect(shown).toEqual([]);
    expect(items).toMatchObject([{ id: "c", status: "error" }]);
  });

  it("shows a subagent with its order, its last action and its tokens", async () => {
    tell("child", "turn/started", { turn: { id: "t1" } });
    const item = { id: "s", type: "collabAgentToolCall", prompt: "look", receiverThreadIds: ["child"] };
    tell("main", "item/completed", { item });
    const action: ChatItem = { id: "r", type: "tool", name: "WebSearch", input: {}, status: "running" };
    tell("child", "item/started", { item: { id: "r", type: "webSearch" } }, action);
    tell("child", "thread/tokenUsage/updated", { tokenUsage: { total: { totalTokens: 900 } } });
    expect(shown).toMatchObject([{ id: "child", kind: "agent", text: "look", tool: "WebSearch", tokens: 900 }]);
    await background.stop("child");
    expect(request).toHaveBeenLastCalledWith("turn/interrupt", { threadId: "child", turnId: "t1" });
    await endAnswer();
    expect(shown).toHaveLength(1);
    tell("child", "turn/completed", { turn: { id: "t1" } });
    expect(shown).toEqual([]);
  });

  it("shows a command of a subagent that goes on after it", async () => {
    tell("child", "turn/started", { turn: { id: "t1" } });
    tell("child", "item/started", { item: command() });
    live = [{ itemId: "c", processId: "9" }];
    tell("child", "turn/completed", { turn: { id: "t1" } });
    await vi.waitFor(() => expect(names()).toEqual(["command: npm run dev"]));
  });

  it("lets nothing go on in a saved conversation", () => {
    const turn = { id: "t", status: "completed", items: [command()] };
    expect(reader.history([turn])).toMatchObject([{ status: "running" }, { id: "c", status: "error" }]);
  });
});

it("gives the tab a state of its own only when the answer has ended", () => {
  const work: BackgroundWork = { id: "a", kind: "agent", text: "", since: 0 };
  const stateOf = (status: ChatInfo["status"], background: BackgroundWork[]) =>
    tabStateOf({ tabId: "t", status, background, models: [], modes: [], commands: [], permissionMode: "" });
  expect(stateOf("idle", [work])).toBe("background");
  expect(stateOf("idle", [])).toBe("idle");
  expect(stateOf("working", [work])).toBe("working");
  expect(stateOf("attention", [work])).toBe("attention");
});
