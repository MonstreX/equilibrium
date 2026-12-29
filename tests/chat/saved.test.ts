import { beforeEach, expect, it, vi } from "vitest";
import { askThread } from "../../src/main/agents/codex/aside";
import type { CodexServer } from "../../src/main/agents/codex/server";
import type { Params } from "../../src/main/agents/rpc";
import type { AgentEvents, AgentStart, ChatAgent, ChatProvider } from "../../src/main/chat/agent";
import { SavedAsks } from "../../src/main/chat/saved";
import { TAB_VARIABLE } from "../../src/main/env/host";

vi.mock("../../src/main/env/run", async (original) => ({
  ...(await original<object>()),
  runningDistros: async () => [],
}));

/** Codex as the copy of a conversation sees it: each turn ends at once. */
const codex = vi.hoisted(() => ({ request: vi.fn(), close: vi.fn(), process: { pid: 7 } }));
vi.mock("../../src/main/agents/codex/server", async (original) => ({
  ...(await original<object>()),
  CodexServer: {
    start: async (
      _start: object,
      events: { notified(method: string, params: Params): void },
      started: (server: CodexServer) => void,
    ) => {
      started(codex as unknown as CodexServer);
      codex.request.mockImplementation(async (method: string) => {
        if (method === "thread/read") return { thread: { model: "m", reasoningEffort: "high" } };
        if (method === "turn/start")
          setImmediate(() => {
            const about = { threadId: "fork" };
            events.notified("item/completed", { ...about, item: { id: "i", type: "agentMessage", text: "done" } });
            events.notified("turn/completed", { ...about, turn: { id: "turn", status: "completed" } });
          });
        return { config: {}, thread: { id: "fork" } };
      });
      return codex;
    },
  },
}));

const saved = { env: "win", path: "C:/shop", profile: "D:/second", sessionId: "s" } as const;
const jobs = { ready: vi.fn(async () => undefined), add: vi.fn(), stop: vi.fn(async () => undefined) };
const close = vi.fn();
const aside = vi.fn<ChatAgent["aside"]>();
let started: AgentStart;
let events: AgentEvents;
const provider = {
  name: "Claude",
  start: (start: AgentStart, told: AgentEvents) => {
    [started, events] = [start, told];
    start.started({ pid: 42 } as Parameters<AgentStart["started"]>[0]);
    return { aside, close } as unknown as ChatAgent;
  },
} as unknown as ChatProvider;
const ask = (signal = new AbortController().signal) => new SavedAsks(jobs).ask(provider, saved, "?", signal, tell);
const never = () => new Promise<never>(() => undefined);
const tell = vi.fn();

beforeEach(() => vi.clearAllMocks());

/** The agent is closed, and all it has started is ended by its mark. */
function expectEnded(): void {
  expect(close).toHaveBeenCalledOnce();
  const mark = started.vars?.[TAB_VARIABLE];
  expect(mark).toBeTruthy();
  expect(jobs.add).toHaveBeenCalledWith(mark, 42);
  expect(jobs.stop).toHaveBeenCalledWith(mark);
}

it("asks a copy of the conversation and ends its agent", async () => {
  aside.mockResolvedValueOnce({ text: "all is done" });
  const answer = await ask();
  expect(answer).toEqual({ text: "all is done" });
  expect(started).toMatchObject({ ...saved, resume: true, copy: true });
  expect(aside.mock.calls[0][0]).toEqual({ question: "?", history: [] });
  expectEnded();
});

it("lets an agent that asks in its own way tell what fails beside the answer", async () => {
  const own = {
    ...provider,
    askSaved: async (...[, , , told]: Parameters<NonNullable<ChatProvider["askSaved"]>>) => {
      told("not in the archive");
      return { text: "done" };
    },
  };
  const { signal } = new AbortController();
  expect(await new SavedAsks(jobs).ask(own, saved, "?", signal, tell)).toEqual({ text: "done" });
  expect(tell).toHaveBeenCalledWith("not in the archive");
});

it("tells why the agent has ended before its answer", async () => {
  aside.mockImplementationOnce(never);
  const asked = expect(ask()).rejects.toThrow("no login");
  await vi.waitFor(() => expect(aside).toHaveBeenCalled());
  events.ended("no login");
  await asked;
  expectEnded();
});

it("ends an agent that does not listen when the user gives up", async () => {
  aside.mockImplementationOnce(never);
  const own = new AbortController();
  const asked = expect(ask(own.signal)).rejects.toThrow();
  await vi.waitFor(() => expect(aside).toHaveBeenCalled());
  own.abort();
  await asked;
  expect(jobs.stop).toHaveBeenCalledWith(started.vars?.[TAB_VARIABLE]);
});

it("starts nothing if the user has given up before", async () => {
  await expect(ask(AbortSignal.abort())).rejects.toThrow();
  expect(jobs.add).not.toHaveBeenCalled();
});

it("ends the agents when the app closes, and starts no more", async () => {
  aside.mockImplementationOnce(never);
  const asks = new SavedAsks(jobs);
  const { signal } = new AbortController();
  const asked = expect(asks.ask(provider, saved, "?", signal, tell)).rejects.toThrow();
  await vi.waitFor(() => expect(aside).toHaveBeenCalled());
  await asks.closeAll();
  expect(jobs.stop).toHaveBeenCalledWith(started.vars?.[TAB_VARIABLE]);
  await asked;
  jobs.add.mockClear();
  await expect(asks.ask(provider, saved, "?", signal, tell)).rejects.toThrow();
  expect(jobs.add).not.toHaveBeenCalled();
});

it("asks Codex with the model and the effort of the conversation", async () => {
  const start = { ...saved, vars: {}, started: vi.fn() };
  expect(await askThread(start, "what is done?", new AbortController().signal)).toEqual({ text: "done" });
  expect(start.started).toHaveBeenCalledWith(codex.process);
  const turn = codex.request.mock.calls.find(([method]) => method === "turn/start")?.[1];
  expect(turn).toMatchObject({ threadId: "fork", model: "m", effort: "high" });
  // A turn that goes on looks interrupted in the copy.
  expect(JSON.stringify(turn)).toContain("may come only from making this copy");
  expect(codex.close).toHaveBeenCalledOnce();
});
