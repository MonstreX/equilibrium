import { expect, it, vi } from "vitest";
import { CodexAside } from "../../src/main/agents/codex/aside";
import type { Params } from "../../src/main/agents/rpc";
import type { ChatAgent } from "../../src/main/chat/agent";
import { Asides } from "../../src/main/chat/asides";

const asked = (question: string) => ({ question, history: [] });

it("gives up a side question that is stopped, also before its agent has started", async () => {
  const signals: AbortSignal[] = [];
  const aside = vi.fn<ChatAgent["aside"]>(
    (_question, signal) =>
      new Promise((_resolve, reject) => {
        signals.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
  );
  let start: (agent: ChatAgent) => void = () => undefined;
  const asides = new Asides(() => new Promise((resolve) => (start = resolve)));
  const early = asides.ask("t", asked("early"));
  asides.stop("t");
  start({ aside } as unknown as ChatAgent);
  await expect(early).rejects.toThrow();
  expect(aside).not.toHaveBeenCalled();

  const late = asides.ask("t", asked("late"));
  start({ aside } as unknown as ChatAgent);
  await vi.waitFor(() => expect(signals).toHaveLength(1));
  asides.stop("another");
  expect(signals[0].aborted).toBe(false);
  asides.stop("t");
  await expect(late).rejects.toThrow();
});

const MAIN = { id: "own", cwd: "C:\\p", model: "m", effort: "high", works: false };
function codexSide(more: Record<string, () => unknown> = {}) {
  const answers: Record<string, () => unknown> = {
    "config/read": () => ({ config: { mcp_servers: { files: {} } } }),
    "thread/fork": () => ({ thread: { id: "fork" } }),
    ...more,
  };
  const request = vi.fn(async (method: string, _params: Params) => answers[method]?.() ?? {});
  const side = new CodexAside(request as <T>(method: string, params: Params) => Promise<T>);
  const calls = (method: string) => request.mock.calls.filter(([name]) => name === method).map(([, params]) => params);
  const tell = (method: string, params: Params) => side.read(method, { threadId: "fork", ...params });
  return { side, calls, tell };
}
const said = (text: string) => ({ item: { id: text, type: "agentMessage", text } });

it("asks a copy of the conversation that is not saved and can run nothing", async () => {
  const { side, calls, tell } = codexSide();
  const history = [{ question: "first?", answer: "one" }];
  const answer = side.ask(MAIN, { question: "second?", history }, new AbortController().signal);
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  const config = {
    mcp_servers: { files: { enabled: false } },
    features: { shell_tool: false, goals: false },
    agents: { enabled: false },
  };
  expect(calls("thread/fork")).toEqual([
    { threadId: "own", cwd: "C:\\p", ephemeral: true, excludeTurns: true, config },
  ]);
  expect(calls("turn/start")[0]).toMatchObject({
    ...{ threadId: "fork", model: "m", effort: "high", approvalPolicy: "never" },
    sandboxPolicy: { type: "readOnly" },
    input: [{ text: expect.stringMatching(/Question: first\?\nAnswer: one\n\nsecond\?$/) }],
  });
  // The conversation itself is read elsewhere.
  expect(side.read("item/completed", { threadId: "own", ...said("other") })).toBe(false);
  tell("turn/started", { turn: { id: "turn" } });
  tell("item/completed", said("I look."));
  expect(tell("item/completed", said("two"))).toBe(true);
  tell("turn/completed", { turn: { id: "turn", status: "completed" } });
  expect(await answer).toEqual({ text: "two" });
  expect(calls("thread/unsubscribe")).toEqual([{ threadId: "fork" }]);
  expect(side.owns("fork")).toBe(false);
});

it("tells the copy of an unfinished turn that the work goes on", async () => {
  const { side, calls } = codexSide();
  const signal = new AbortController().signal;
  for (const works of [true, false]) side.ask({ ...MAIN, works }, asked("why?"), signal).catch(() => undefined);
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(2));
  const texts = calls("turn/start").map((params) => JSON.stringify(params));
  expect(texts.map((text) => text.includes("was not interrupted"))).toEqual([true, false]);
});

it("stops a side turn of Codex as soon as that is possible", async () => {
  const { side, calls, tell } = codexSide();
  const stop = new AbortController();
  const answer = side.ask(MAIN, asked("why?"), stop.signal);
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  stop.abort();
  expect(calls("turn/interrupt")).toEqual([]);
  tell("turn/started", { turn: { id: "turn" } });
  expect(calls("turn/interrupt")).toEqual([{ threadId: "fork", turnId: "turn" }]);
  tell("turn/completed", { turn: { id: "turn", status: "interrupted" } });
  await expect(answer).rejects.toThrow("interrupted");
});

it("tells why Codex gave no answer", async () => {
  const signal = new AbortController().signal;
  const missing = () => {
    throw new Error("no rollout found for thread id own");
  };
  await expect(codexSide({ "thread/fork": missing }).side.ask(MAIN, asked("why?"), signal)).rejects.toThrow(
    "Nothing has been said",
  );

  const { side, calls, tell } = codexSide();
  const failed = side.ask(MAIN, asked("why?"), signal);
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(1));
  tell("turn/completed", { turn: { id: "turn", status: "failed", error: { message: "the limit" } } });
  await expect(failed).rejects.toThrow("the limit");

  const silent = side.ask(MAIN, asked("why?"), signal);
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(2));
  tell("turn/completed", { turn: { id: "turn", status: "completed" } });
  await expect(silent).rejects.toThrow("no answer");

  // Codex has ended and tells nothing any more.
  const cut = side.ask(MAIN, asked("why?"), signal);
  await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(3));
  side.close();
  await expect(cut).rejects.toThrow();
});
