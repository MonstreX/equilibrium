import { beforeEach, expect, it, vi } from "vitest";
import { codex } from "../../src/main/agents/codex/chat";
import { commandsOf, isCompact } from "../../src/main/agents/codex/commands";
import type { Params, RpcEvents } from "../../src/main/agents/rpc";

/** Refuses what the turn is asked to take. */
let refuse: (() => void) | undefined;
let server: RpcEvents;
const usual = { approvalPolicy: "on-request", sandbox: { type: "readOnly" } };
const request = vi.fn(async (method: string, _params: Params = {}) => {
  if (method === "thread/start") return { thread: { id: "own" }, model: "m", ...usual };
  if (method === "turn/steer") return new Promise((_done, fail) => (refuse = () => fail(new Error("No turn"))));
  return {};
});

vi.mock("../../src/main/agents/codex/server", async (original) => {
  const start = async (_start: unknown, events: RpcEvents, started: (made: unknown) => void) => {
    server = events;
    const made = { request, close: vi.fn(), process: {} };
    started(made);
    return made;
  };
  return { ...(await original<object>()), CodexServer: { start } };
});

const events = {
  ...{ item: vi.fn(), info: vi.fn(), taken: vi.fn(), reset: vi.fn(), limits: vi.fn(), ended: vi.fn() },
};
const message = (text: string) => ({ id: text, text, images: [] });
const sent = (method: string) =>
  request.mock.calls.flatMap(([name, params]) => (name === method ? [params?.clientUserMessageId] : []));
const tell = (method: string, params: Params) => server.notified?.(method, { threadId: "own", ...params });
const has = (clientId: string) => tell("item/started", { item: { type: "userMessage", id: "u", clientId } });
const ends = (status: string) => tell("turn/completed", { turn: { id: "turn", status } });
const settled = () => new Promise((done) => setImmediate(done));

/** An agent in the middle of its answer to "one". */
async function answering() {
  const start = { env: "win" as const, path: "C:\\p", profile: null, sessionId: "own", vars: {} };
  const agent = codex.start({ ...start, resume: false, options: {}, started: () => undefined }, events);
  agent.send(message("one"));
  await vi.waitFor(() => expect(sent("turn/start")).toEqual(["one"]));
  tell("turn/started", { turn: { id: "turn" } });
  events.taken.mockClear();
  return agent;
}

beforeEach(() => {
  vi.clearAllMocks();
  refuse = undefined;
});

it("compacts the conversation by a request of its own, after the present turn", async () => {
  const agent = await answering();
  agent.send(message("/compact"), true);
  agent.send(message("two"));
  await settled();
  expect(sent("turn/steer")).toEqual([]);
  ends("completed");
  await vi.waitFor(() => expect(request).toHaveBeenCalledWith("thread/compact/start", { threadId: "own" }));
  expect(events.taken).toHaveBeenLastCalledWith("/compact");
  expect(sent("turn/start")).toEqual(["one"]);
  // The next message waits until the conversation is compacted.
  tell("turn/started", { turn: { id: "compacting" } });
  tell("turn/completed", { turn: { id: "compacting", status: "completed" } });
  await vi.waitFor(() => expect(sent("turn/start")).toEqual(["one", "two"]));
});

it("offers the compaction before the skills, and takes only the command for it", () => {
  const skill = { name: "tidy", description: "Tidies up", path: "/s", enabled: true };
  expect(commandsOf([skill]).map(({ name }) => name)).toEqual(["compact", "tidy"]);
  expect(["/compact", " /compact now", "/compacted", "use /compact"].map(isCompact)).toEqual([
    true,
    true,
    false,
    false,
  ]);
});

it("puts a message into the turn if it may go there, and otherwise lets it wait", async () => {
  const agent = await answering();
  agent.send(message("later"));
  expect(sent("turn/steer")).toEqual([]);
  agent.send(message("now"), true);
  expect(request.mock.lastCall).toMatchObject(["turn/steer", { threadId: "own", expectedTurnId: "turn" }]);
  expect(sent("turn/steer")).toEqual(["now"]);
  // Codex has agreed, but only its own news tells that the turn has the message.
  await settled();
  expect(events.taken).not.toHaveBeenCalled();
  has("now");
  expect(events.taken.mock.calls).toEqual([["now"]]);
  ends("completed");
  expect(sent("turn/start")).toEqual(["one", "later"]);
});

it("begins the next turn with a message that the turn has not taken before its end", async () => {
  const agent = await answering();
  agent.send(message("now"), true);
  ends("interrupted");
  expect(sent("turn/start")).toEqual(["one", "now"]);
  // The refusal comes late and changes nothing any more.
  refuse?.();
  await settled();
  expect(sent("turn/start")).toEqual(["one", "now"]);
  expect(events.taken.mock.calls).toEqual([["now"]]);
});

it("keeps a refused message in its place in the queue", async () => {
  const agent = await answering();
  agent.send(message("two"), true);
  refuse?.();
  await settled();
  agent.send(message("three"));
  expect(await agent.takeBack?.(["two", "three"])).toEqual(["two", "three"]);
});

it("does not give back a message that the turn has taken, and tells so only when it is known", async () => {
  const agent = await answering();
  agent.send(message("two"), true);
  const back = vi.fn();
  agent.takeBack?.(["two"]).then(back);
  await settled();
  expect(back).not.toHaveBeenCalled();
  has("two");
  await settled();
  expect(back.mock.calls).toEqual([[[]]]);
  ends("completed");
  expect(sent("turn/start")).toEqual(["one"]);
});

it("gives a message back when the turn has ended without it, and begins no new turn with it", async () => {
  const agent = await answering();
  agent.send(message("two"), true);
  agent.send(message("three"));
  // Asked twice, as when the user chooses once more who goes on.
  const back = [agent.takeBack?.(["two", "three"]), agent.takeBack?.(["two"])];
  events.info.mockClear();
  ends("interrupted");
  expect(events.info).toHaveBeenCalledWith(expect.objectContaining({ status: "idle" }));
  expect(await Promise.all(back)).toEqual([["two", "three"], ["two"]]);
  refuse?.();
  await settled();
  expect(sent("turn/start")).toEqual(["one"]);
});

it("gives a message back that the turn refuses, or if Codex itself ends", async () => {
  const agent = await answering();
  agent.send(message("two"), true);
  const refused = agent.takeBack?.(["two"]);
  refuse?.();
  expect(await refused).toEqual(["two"]);
  agent.send(message("three"), true);
  const left = agent.takeBack?.(["three"]);
  server.ended?.("gone");
  expect(await left).toEqual(["three"]);
});

it("asks a turn that has just begun for what was sent before that", async () => {
  const agent = await answering();
  ends("completed");
  agent.send(message("two"));
  agent.send(message("three"), true);
  expect(sent("turn/steer")).toEqual([]);
  tell("turn/started", { turn: { id: "next" } });
  expect(sent("turn/steer")).toEqual(["three"]);
});
