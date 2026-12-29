import { expect, it } from "vitest";
import { CodexReader } from "../../src/main/agents/codex/reader";
import type { ToolItem } from "../../src/renderer/chat/tools";
import { mergeItem } from "../../src/shared/chat";
import { allTasks, isTaskStep, savedTasks, tasksOf } from "../../src/shared/tasks";
import type { ChatItem } from "../../src/shared/types";

let number = 0;
const tool = (name: string, input: Record<string, unknown>, more: Partial<ToolItem> = {}): ToolItem => ({
  ...{ id: `i${number++}`, type: "tool", name, input, status: "done" },
  ...more,
});
const made = (id: string, subject: string) =>
  tool(
    "TaskCreate",
    { subject, activeForm: `${subject}…` },
    { result: `Task #${id} created successfully: ${subject}` },
  );
const marked = (taskId: string, status: string) => tool("TaskUpdate", { taskId, status });
const said = (queued = false): ChatItem => ({ id: `i${number++}`, type: "user", text: "go on", queued });
const shown = (items: ChatItem[]) => tasksOf(items).map(({ text, status }) => `${text}: ${status}`);

it("follows the tasks of Claude Code one by one", () => {
  const items = [said(), made("1", "read"), made("2", "write"), made("3", "check"), marked("1", "completed")];
  items.push(marked("2", "in_progress"));
  expect(shown(items)).toEqual(["read: completed", "write: in_progress", "check: pending"]);
  expect(tasksOf(items)[1].doing).toBe("write…");
  // Another name of the field, a new text and a task that is not needed any more.
  items.push(tool("TaskUpdate", { task_id: "3", subject: "check all" }), marked("2", "deleted"));
  expect(shown(items)).toEqual(["read: completed", "check all: pending"]);
});

it("takes a task only when the agent has made it", () => {
  const running = tool("TaskCreate", { subject: "read" }, { status: "running" });
  const failed = tool("TaskCreate", { subject: "read" }, { status: "error", result: "Task #1 created" });
  expect(tasksOf([running, failed, marked("7", "completed")])).toEqual([]);
  // A failure is news for the user, a step that has worked is not.
  expect([running, failed, tool("Bash", { command: "ls" })].map(isTaskStep)).toEqual([true, false, false]);
});

it("reads lists that come as a whole", () => {
  const todos = (status: string) => ({ todos: [{ content: "read", status, activeForm: "Reading" }] });
  expect(shown([tool("TodoWrite", todos("in_progress"))])).toEqual(["read: in_progress"]);
  // A subagent keeps its own list.
  const own = tool("TodoWrite", todos("completed"), { parentId: "task" });
  expect(shown([tool("TodoWrite", todos("pending")), own])).toEqual(["read: pending"]);
  const steps = [
    { step: "look", status: "completed" },
    { step: "write", status: "inProgress" },
    { step: "check", status: "pending" },
  ];
  const plan = new CodexReader().plan({ threadId: "t", turnId: "turn", explanation: null, plan: steps });
  expect(shown([plan])).toEqual(["look: completed", "write: in_progress", "check: pending"]);
  expect(shown([tool("CodexPlan", { plan: "broken" })])).toEqual([]);
});

it("lets a list go with the next message only when all of it is done", () => {
  const list = [made("1", "read"), made("2", "write"), marked("1", "completed")];
  expect(shown([...list, said()])).toHaveLength(2);
  const done = [...list, marked("2", "completed")];
  expect(shown(done)).toHaveLength(2);
  // The agent has not taken this message yet.
  expect(shown([...done, said(true)])).toHaveLength(2);
  expect(shown([...done, said()])).toEqual([]);
  expect(shown([...done, said(), made("3", "more")])).toEqual(["more: pending"]);
});

it("shows a task again that the agent has opened again", () => {
  const items = [made("1", "read"), made("2", "write"), marked("1", "completed"), marked("2", "completed"), said()];
  expect(shown(items)).toEqual([]);
  items.push(marked("2", "in_progress"));
  expect(shown(items)).toEqual(["write: in_progress"]);
  expect(shown([...items, marked("2", "completed")])).toEqual(["write: completed"]);
});

it("keeps a plan that is done after a word of the user in the same turn", () => {
  const reader = new CodexReader();
  const plan = (status: string) => reader.plan({ turnId: "turn", plan: [{ step: "look", status }] });
  const items = [plan("inProgress"), said(), plan("completed")].reduce<ChatItem[]>(mergeItem, []);
  expect(shown(items)).toEqual(["look: completed"]);
  expect(shown([...items, said()])).toEqual([]);
});

it("brings back only an unfinished list with a saved conversation", () => {
  const saved = (items: ChatItem[]) => [savedTasks(allTasks(items))].filter((item) => item !== undefined);
  const list = [made("1", "read"), made("2", "write"), marked("1", "completed")];
  expect(shown(saved(list))).toEqual(["read: completed", "write: pending"]);
  const done = saved([...list, marked("2", "completed")]);
  expect(shown(done)).toEqual([]);
  expect(shown([...done, marked("2", "in_progress")])).toEqual(["write: in_progress"]);
  expect(saved([said()])).toEqual([]);
});

it("gives a number that is used again to the new task", () => {
  const items = [made("1", "read"), marked("1", "completed"), said(), made("1", "write"), marked("1", "in_progress")];
  expect(shown(items)).toEqual(["write: in_progress"]);
});
