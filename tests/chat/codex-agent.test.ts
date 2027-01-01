import { beforeEach, expect, it, vi } from "vitest";
import { codex } from "../../src/main/agents/codex/chat";
import type { Params, RpcEvents } from "../../src/main/agents/rpc";
import type { AgentStart } from "../../src/main/chat/agent";
import type { ChatItem } from "../../src/shared/types";

let server: RpcEvents;
const FULL = { approvalPolicy: "never", sandbox: { type: "dangerFullAccess" } };
const USUAL = { approvalPolicy: "on-request", sandbox: { type: "readOnly" } };
const answers: Record<string, (params: Params) => unknown> = {
  "thread/start": ({ ephemeral }) => ({ thread: { id: ephemeral ? "probe" : "own" }, model: "m", ...USUAL }),
  // The last turn of the conversation had all rights.
  "thread/resume": () => ({ thread: { id: "own", turns: [] }, model: "m", ...FULL }),
  "turn/start": () => ({ turn: { id: "turn" } }),
  "config/read": () => ({
    config: { mcp_servers: { "my.files": { command: "x" }, "ade-browser": { command: "y" } } },
  }),
};
const request = vi.fn(async (method: string, params: Params = {}) => answers[method]?.(params) ?? {});

vi.mock("../../src/main/agents/codex/server", async (original) => {
  const real = await original<typeof import("../../src/main/agents/codex/server")>();
  const start = async (_start: unknown, events: RpcEvents, started: (made: unknown) => void) => {
    server = events;
    const made = { request, close: vi.fn(), process: {} };
    started(made);
    return made;
  };
  return { ...real, CodexServer: { start } };
});

const items: ChatItem[] = [];
const events = {
  item: (item: ChatItem) => items.push(item),
  ...{ info: vi.fn(), taken: vi.fn(), reset: vi.fn(), limits: vi.fn(), ended: vi.fn() },
};
const begin = (resume: boolean, options: AgentStart["options"] = {}) =>
  codex.start(
    {
      ...{ env: "win", path: "C:\\p", profile: null, sessionId: "own", vars: {}, started: () => undefined },
      ...{ resume, options },
    },
    events,
  );
const message = (text: string) => ({ id: text, text, images: [] });
const calls = (method: string) => request.mock.calls.filter(([name]) => name === method).map(([, params]) => params);
const tell = (method: string, params: Params) => server.notified?.(method, params);

beforeEach(() => {
  items.length = 0;
  vi.clearAllMocks();
});

it("takes the usual rights from the settings and not from the last turn of the conversation", async () => {
  const agent = begin(true, { permissionMode: "bypassPermissions" });
  agent.send(message("one"));
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  expect(calls("turn/start")[0]).toMatchObject({ approvalPolicy: "never" });
  await agent.configure({ permissionMode: "default" });
  agent.send(message("two"));
  tell("turn/completed", { threadId: "own", turn: { id: "turn", status: "completed" } });
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(2));
  expect(calls("turn/start")[1]).toMatchObject({ approvalPolicy: "on-request", sandboxPolicy: { type: "readOnly" } });
  // The conversation that was only asked for the rights is given up.
  expect(calls("thread/unsubscribe")).toEqual([{ threadId: "probe" }]);
  // The servers run for the conversation itself only. Codex would not start with one of the options without a command.
  const off = { "my.files": { enabled: false }, "ade-browser": { command: "none", enabled: false } };
  expect(calls("thread/start")).toEqual([{ cwd: "C:\\p", ephemeral: true, config: { mcp_servers: off } }]);
});

it("keeps the permission profile of the settings, and lets only the user answer", async () => {
  const started = answers["thread/start"];
  answers["thread/start"] = (params) => ({ ...(started(params) as object), activePermissionProfile: { id: "mine" } });
  const agent = begin(false);
  agent.send(message("one"));
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  answers["thread/start"] = started;
  expect(calls("turn/start")[0]).toMatchObject({ permissions: "mine", approvalsReviewer: "user" });
  // Codex refuses both together.
  expect(calls("turn/start")[0]).not.toHaveProperty("sandboxPolicy");
  await agent.configure({ permissionMode: "readOnly" });
  tell("turn/completed", { threadId: "own", turn: { id: "turn", status: "completed" } });
  agent.send(message("two"));
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(2));
  expect(calls("turn/start")[1]).toMatchObject({ sandboxPolicy: { type: "readOnly" }, approvalsReviewer: "user" });
  expect(calls("turn/start")[1]).not.toHaveProperty("permissions");
});

it("gives back what it has not begun with, and rests after the answer then", async () => {
  const agent = begin(false);
  for (const text of ["one", "two", "three"]) agent.send(message(text));
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  expect(await agent.takeBack?.(["one", "two", "three"])).toEqual(["two", "three"]);
  tell("turn/completed", { threadId: "own", turn: { id: "turn", status: "completed" } });
  expect(status()).toBe("idle");
  expect(calls("turn/start")).toHaveLength(1);
});

it("tells about a request it does not know", async () => {
  begin(false);
  await vi.waitFor(() => expect(calls("thread/start")).toHaveLength(1));
  expect(server.asked?.("something/new", { threadId: "own", turnId: "t" }, 9)).toBeUndefined();
  expect(items).toEqual([expect.objectContaining({ type: "notice", text: expect.stringContaining("something/new") })]);
});

it("stops a turn as soon as it has a number", async () => {
  const agent = begin(false);
  agent.send(message("one"));
  await agent.interrupt();
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  expect(calls("turn/interrupt")).toEqual([]);
  tell("turn/started", { threadId: "own", turn: { id: "turn" } });
  expect(calls("turn/interrupt")).toEqual([{ threadId: "own", turnId: "turn" }]);
  tell("turn/completed", { threadId: "own", turn: { id: "turn", status: "interrupted" } });
  agent.send(message("two"));
  tell("turn/started", { threadId: "own", turn: { id: "next" } });
  expect(calls("turn/interrupt")).toHaveLength(1);
});

it("keeps a stop until the turn has begun, since Codex refuses it before, even with the right number", async () => {
  const agent = begin(false);
  agent.send(message("one"));
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  // The answer with the number is there, but not the news that the turn has begun.
  await new Promise((done) => setImmediate(done));
  await agent.interrupt();
  expect(calls("turn/interrupt")).toEqual([]);
  tell("turn/started", { threadId: "own", turn: { id: "turn" } });
  expect(calls("turn/interrupt")).toEqual([{ threadId: "own", turnId: "turn" }]);
});

it("does not stop the first message because of a click before it", async () => {
  const agent = begin(false);
  await agent.interrupt();
  await vi.waitFor(() => expect(events.info).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "own" })));
  agent.send(message("one"));
  tell("turn/started", { threadId: "own", turn: { id: "turn" } });
  expect(calls("turn/interrupt")).toEqual([]);
});

const status = () => events.info.mock.calls.flatMap(([info]) => info.status ?? []).at(-1);

it("keeps the question of a subagent open after the end of the main turn", async () => {
  const agent = begin(false);
  agent.send(message("one"));
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  tell("turn/started", { threadId: "own", turn: { id: "turn" } });
  const ask = (threadId: string, turnId: string, id: number) =>
    server.asked?.("item/commandExecution/requestApproval", { threadId, turnId, command: "ls" }, id);
  const [own, sub] = [ask("own", "turn", 1), ask("sub", "sub-turn", 2)];
  tell("turn/completed", { threadId: "own", turn: { id: "turn", status: "completed" } });
  // The question of the ended turn is refused, since nobody waits for its answer.
  await expect(own).resolves.toEqual({ decision: "decline" });
  expect(items.filter(({ type }) => type === "permission").at(-1)).toMatchObject({
    id: "ask:turn:1",
    answer: "denied",
  });
  expect(status()).toBe("attention");
  // A comment goes to the one who has asked, and then nothing works in the chat any more.
  agent.answer("ask:sub-turn:2", { kind: "deny", message: "Use dir" });
  await expect(sub).resolves.toEqual({ decision: "decline" });
  expect(calls("turn/steer")).toEqual([
    expect.objectContaining({
      threadId: "sub",
      expectedTurnId: "sub-turn",
      input: [expect.objectContaining({ text: "Use dir" })],
    }),
  ]);
  expect(status()).toBe("idle");
});

it("shows what a subagent asks for, and takes the question back", async () => {
  begin(false);
  await vi.waitFor(() => expect(calls("thread/start")).toHaveLength(1));
  const changes = [{ path: "a.txt", kind: { type: "add" }, diff: "x" }];
  const item = { id: "edit", type: "fileChange", status: "inProgress", changes };
  tell("item/started", { threadId: "sub", item });
  // Its actions do not get into the chat, only its questions do.
  expect(items).toEqual([]);
  const params = { threadId: "sub", turnId: "t", itemId: "edit" };
  const answer = server.asked?.("item/fileChange/requestApproval", params, 5);
  expect(items).toEqual([expect.objectContaining({ type: "permission", input: { changes } })]);
  tell("serverRequest/resolved", { threadId: "sub", requestId: 5 });
  expect(items.at(-1)).toMatchObject({ type: "permission", answer: "denied" });
  await expect(answer).resolves.toEqual({ decision: "decline" });
});

const COMMAND = "item/commandExecution/requestApproval";
const ALLOWED = { decision: "accept" };

it("lets everything pass as soon as the user gives all rights, also in the middle of a turn", async () => {
  const agent = begin(false);
  agent.send(message("one"));
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  tell("turn/started", { threadId: "own", turn: { id: "turn" } });
  const own = { threadId: "own", turnId: "turn" };
  // A rule for ever is offered, but the mode gives only this one permission.
  const waiting = server.asked?.(COMMAND, { ...own, command: "ls", proposedExecpolicyAmendment: ["ls"] }, 1);
  const questions = [{ id: "q", header: "Way", question: "Which?", options: null }];
  const choice = server.asked?.("item/tool/requestUserInput", { ...own, questions }, 2);
  expect(status()).toBe("attention");
  await agent.configure({ permissionMode: "bypassPermissions" });
  await expect(waiting).resolves.toEqual(ALLOWED);
  expect(items.at(-1)).toMatchObject({ id: "ask:turn:1", answer: "allowed" });
  // What only the user can know still waits for them.
  expect(status()).toBe("attention");
  agent.answer("ask:turn:2", { kind: "answers", answers: { "Which?": "this" } });
  await expect(choice).resolves.toEqual({ answers: { q: { answers: ["this"] } } });
  expect(status()).toBe("working");

  events.info.mockClear();
  await expect(server.asked?.(COMMAND, { ...own, command: "dir" }, 3)).resolves.toEqual(ALLOWED);
  const sub = { threadId: "sub", turnId: "sub-turn", itemId: "edit" };
  await expect(server.asked?.("item/fileChange/requestApproval", sub, 4)).resolves.toEqual(ALLOWED);
  const permissions = { network: { enabled: true } };
  await expect(server.asked?.("item/permissions/requestApproval", { ...own, permissions }, 5)).resolves.toEqual({
    ...{ permissions, scope: "turn" },
  });
  expect(items.slice(-3)).toEqual([3, 4, 5].map(() => expect.objectContaining({ answer: "allowed" })));
  // Nobody is called to the window for them.
  expect(events.info).not.toHaveBeenCalled();
});

it("asks again after the user has taken the rights back, and in every other mode", async () => {
  const agent = begin(false, { permissionMode: "bypassPermissions" });
  await vi.waitFor(() => expect(calls("thread/start")).toHaveLength(1));
  for (const [id, permissionMode] of ["default", "readOnly", "acceptEdits"].entries()) {
    await agent.configure({ permissionMode });
    const asked = server.asked?.(COMMAND, { threadId: "own", turnId: "turn", command: "ls" }, id);
    expect(items.at(-1)).not.toHaveProperty("answer");
    // Another setting is no permission.
    await agent.configure({ effort: "high" });
    expect(status()).toBe("attention");
    agent.answer(`ask:turn:${id}`, { kind: "deny" });
    await expect(asked).resolves.toEqual({ decision: "decline" });
  }
});

it("answers a report that was asked before the conversation is open", async () => {
  const agent = begin(false);
  const report = await agent.report();
  expect(report.problems).toEqual([]);
  expect(calls("mcpServerStatus/list")).toEqual([{ threadId: "own", detail: "toolsAndAuthOnly" }]);
});

it("names the effort of the model", async () => {
  const model = { displayName: "M", description: "", hidden: false, supportedReasoningEfforts: [] };
  const data = [
    { ...model, model: "m", defaultReasoningEffort: "medium", isDefault: true },
    { ...model, model: "n", defaultReasoningEffort: "high", isDefault: false },
  ];
  answers["model/list"] = () => ({ data });
  const agent = begin(false);
  await vi.waitFor(() => expect(events.info).toHaveBeenCalledWith({ effort: "medium" }));
  expect(events.info).toHaveBeenCalledWith(expect.objectContaining({ model: "m" }));
  // The marks of the lists.
  const { models } = events.info.mock.calls.map(([info]) => info).findLast((info) => info.models?.length);
  expect(models).toEqual([
    expect.objectContaining({ id: "m", isDefault: true, defaultEffort: "medium" }),
    expect.objectContaining({ id: "n", isDefault: false, defaultEffort: "high" }),
  ]);
  await agent.configure({ model: "n" });
  expect(events.info).toHaveBeenLastCalledWith({ effort: "high" });
  delete answers["model/list"];
});

it("names the mode that the settings come to only if it allows the same", async () => {
  const started = answers["thread/start"];
  const usual = async (told: object) => {
    events.info.mockClear();
    answers["thread/start"] = (params) => ({ ...(started(params) as object), ...told });
    begin(false);
    await vi.waitFor(() => expect(events.info).toHaveBeenCalledWith(expect.objectContaining({ model: "m" })));
    return events.info.mock.calls.map(([info]) => info).find((info) => "usualMode" in info)?.usualMode;
  };
  const sandbox = { type: "workspaceWrite", writableRoots: [], networkAccess: false };
  // Without a word in the settings Codex names one of its own profiles.
  expect(await usual({ sandbox, activePermissionProfile: { id: ":workspace", extends: null } })).toBe("workspaceWrite");
  expect(await usual({ activePermissionProfile: { id: ":read-only", extends: null } })).toBe("readOnly");
  expect(await usual({ activePermissionProfile: { id: "mine", extends: ":read-only" } })).toBeUndefined();
  expect(await usual({ sandbox: { ...sandbox, networkAccess: true } })).toBeUndefined();
  expect(await usual({ sandbox: { ...sandbox, writableRoots: ["D:\\other"] } })).toBeUndefined();
  expect(await usual({ sandbox, approvalPolicy: "never" })).toBeUndefined();
  answers["thread/start"] = started;
});
