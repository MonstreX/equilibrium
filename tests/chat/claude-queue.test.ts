import { expect, it, vi } from "vitest";
import { claude } from "../../src/main/agents/claude/chat";

const cancel = vi.hoisted(() => vi.fn());
vi.mock("../../src/main/agents/claude/program", () => ({ claudeCommand: () => "claude" }));
const inbox = vi.hoisted(() => ({ messages: undefined as AsyncIterable<{ priority?: string }> | undefined }));
function took(messages: typeof inbox.messages): object {
  inbox.messages = messages;
  return {};
}
vi.mock("@anthropic-ai/claude-agent-sdk", async (original) => ({
  ...(await original<typeof import("@anthropic-ai/claude-agent-sdk")>()),
  query: ({ prompt }: { prompt: AsyncIterable<{ priority?: string }> }) => ({
    ...took(prompt),
    // It neither answers nor ends.
    [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }),
    initializationResult: () => new Promise(() => undefined),
    cancelAsyncMessage: cancel,
    close: () => undefined,
  }),
}));

it("lets a message wait for the end of the answer unless it may go into it", async () => {
  const events = { item: vi.fn(), info: vi.fn(), taken: vi.fn(), reset: vi.fn(), limits: vi.fn(), ended: vi.fn() };
  const start = { env: "win" as const, path: "C:\\p", profile: null, sessionId: "own", vars: {} };
  const agent = claude.start({ ...start, resume: false, options: {}, started: () => undefined }, events);
  agent.send({ id: "one", text: "one", images: [] });
  agent.send({ id: "two", text: "two", images: [] }, true);
  agent.close();
  const got: (string | undefined)[] = [];
  for await (const { priority } of inbox.messages ?? []) got.push(priority);
  expect(got).toEqual(["later", "next"]);
});

it("gives back only what Claude Code has not begun with, and nothing if its version cannot", async () => {
  const events = { item: vi.fn(), info: vi.fn(), taken: vi.fn(), reset: vi.fn(), limits: vi.fn(), ended: vi.fn() };
  const start = { env: "win" as const, path: "C:\\p", profile: null, sessionId: "own", vars: {} };
  const agent = claude.start({ ...start, resume: false, options: {}, started: () => undefined }, events);
  for (const text of ["one", "two", "three"]) agent.send({ id: text, text, images: [] });
  cancel.mockImplementation(async (id: string) => id !== "one");
  expect(await agent.takeBack?.(["one", "two", "three"])).toEqual(["two", "three"]);
  cancel.mockRejectedValue(new Error("Unsupported control request subtype"));
  expect(await agent.takeBack?.(["two"])).toEqual([]);
  agent.close();
});
