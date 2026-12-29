import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvents, ChatAgent, ChatOptions, ChatProvider } from "../../src/main/chat/agent";
import { Chats } from "../../src/main/chat/chats";
import { closeTasks } from "../../src/main/chat/kept";
import { Store } from "../../src/main/store";
import { tasksOf } from "../../src/shared/tasks";
import type { ChatItem, ChatTab } from "../../src/shared/types";

vi.mock("../../src/main/env/stop", () => ({ TAB_VARIABLE: "ADE_TAB", stopTab: async () => undefined }));

let tell: AgentEvents;
const agent: ChatAgent = {
  ...{ send: vi.fn(), interrupt: async () => undefined, answer: vi.fn(), stopWork: vi.fn(), close: vi.fn() },
  configure: async (options: ChatOptions) => options,
  report: async () => ({ limits: [], models: [], servers: [], problems: [] }),
  aside: async () => ({ text: "" }),
};
const load = vi.fn<ChatProvider["load"]>();
const provider: ChatProvider = {
  ...{ name: "Claude", modes: ["default"], sessions: {} as ChatProvider["sessions"], load },
  start: (_start, events) => {
    tell = events;
    return { ...agent };
  },
};
const events = { info: vi.fn(), item: vi.fn(), reset: vi.fn(), returned: vi.fn(), state: vi.fn(), limits: vi.fn() };
const jobs = { ready: async () => undefined, add: vi.fn(), stop: async () => undefined };

let root: string;
let store: Store;
let chats: Chats;

/** The app starts anew with what is saved of its state. */
async function begin(): Promise<void> {
  chats = new Chats(
    store,
    jobs,
    () => provider,
    () => undefined,
    events,
  );
  await chats.open("t");
  await vi.waitFor(() => expect(chats.states().t).toBe("idle"));
}
async function restart(): Promise<void> {
  await chats.closeAll();
  store.flush();
  store = new Store(root, () => undefined);
  await begin();
}
const tab = () => store.tab("t") as ChatTab;
const shown = async () =>
  tasksOf((await chats.open("t")).items).map(({ text, status, past }) => `${text}: ${status}${past ? ", past" : ""}`);
const step = (id: string, name: string, input: Record<string, unknown>, result = "ok") =>
  tell.item({ id, type: "tool", name, input, result, status: "done" });
const create = (number: string, subject: string) =>
  step(`c${number}`, "TaskCreate", { subject }, `Task #${number} created successfully: ${subject}`);
const said: ChatItem = { id: "said", type: "text", text: "what the file has of it" };

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  store.state.tabs.push({ id: "t", projectId: "p", kind: "chat", title: "Claude chat", provider: "claude" });
  load.mockResolvedValue({ items: [said] });
  await begin();
  tell.info({ sessionId: "s" });
});
afterEach(async () => {
  await chats.closeAll();
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

it("knows an unfinished list after a restart, though the file does not tell of it", async () => {
  create("1", "read");
  create("2", "write");
  step("u1", "TaskUpdate", { taskId: "1", status: "completed" });
  await restart();
  expect(await shown()).toEqual(["read: completed", "write: pending"]);
  // The next steps go on with it, and a second restart does not forget them.
  create("3", "check");
  await restart();
  step("u2", "TaskUpdate", { taskId: "2", status: "in_progress" });
  expect(await shown()).toEqual(["read: completed", "write: in_progress", "check: pending"]);
});

it("takes the list of the tab instead of the one the file has told of", async () => {
  create("1", "read");
  create("2", "write");
  const tasks = [{ id: "2", text: "write", doing: "", status: "pending" }];
  const saved: ChatItem = { id: "saved-tasks", type: "tool", name: "SavedTasks", input: { tasks }, status: "done" };
  load.mockResolvedValue({ items: [said, saved] });
  await restart();
  expect(await shown()).toEqual(["read: pending", "write: pending"]);
});

it("does not bring back a finished list, and forgets it with the conversation", async () => {
  create("1", "read");
  step("u1", "TaskUpdate", { taskId: "1", status: "completed" });
  expect(await shown()).toEqual(["read: completed"]);
  await restart();
  expect(await shown()).toEqual([]);
  // The agent may still open it again.
  step("u2", "TaskUpdate", { taskId: "1", status: "in_progress" });
  expect(await shown()).toEqual(["read: in_progress"]);
  tell.reset();
  expect(await shown()).toEqual([]);
  expect(tab().tasks).toBeUndefined();
});

it("keeps a list closed over a restart until the agent changes it", async () => {
  create("1", "read");
  closeTasks(store, "t");
  await restart();
  expect(tab().tasksClosed).toBe(true);
  // Nothing of this is shown in the list.
  step("u1", "TaskUpdate", { taskId: "1", addBlockedBy: ["7"] });
  step("l1", "TaskList", {});
  expect(tab().tasksClosed).toBe(true);
  step("u2", "TaskUpdate", { taskId: "1", status: "in_progress" });
  expect(tab().tasksClosed).toBeUndefined();
  // It looks again as it did when it was closed.
  step("u3", "TaskUpdate", { taskId: "1", status: "pending" });
  expect(tab().tasksClosed).toBeUndefined();
});

it("shows a later plan with the same words as a closed one", async () => {
  const plan = (id: string, status: string) => step(id, "CodexPlan", { plan: [{ step: "Run the tests", status }] });
  plan("p1", "inProgress");
  closeTasks(store, "t");
  plan("p2", "completed");
  tell.item({ id: "q", type: "user", text: "again" });
  plan("p3", "inProgress");
  expect(await shown()).toEqual(["Run the tests: in_progress"]);
  expect(tab().tasksClosed).toBeUndefined();
});

it("tells of the end of an answer at once, though something goes on in the background, and only once", async () => {
  events.state.mockClear();
  const background = [{ id: "b", kind: "command" as const, text: "npm run dev", since: 0 }];
  tell.info({ status: "working" });
  tell.info({ background });
  tell.info({ status: "idle" });
  tell.info({ background: [] });
  expect(events.state.mock.calls.map(([, state, acted]) => [state, acted])).toEqual([
    ["working", false],
    ["background", true],
    ["idle", false],
  ]);
});
