import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { beforeEach, expect, it, vi } from "vitest";
import { claude } from "../../src/main/agents/claude/chat";
import type { AgentEvents, AgentStart } from "../../src/main/chat/agent";

/** Messages the stand-in for the library has still to give, and who waits for the next one. */
const line = vi.hoisted(() => ({
  options: undefined as unknown,
  settings: {},
  next: (_message: unknown): void => undefined,
}));
const MODELS = vi.hoisted(() => [
  { value: "default", resolvedModel: "claude-opus-5-6", displayName: "Default (recommended)", description: "" },
  { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "" },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku", description: "" },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-6", displayName: "Sonnet", description: "" },
  { value: "opusplan", resolvedModel: "claude-sonnet-5-6", displayName: "Opus Plan Mode", description: "" },
]);
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: ({ options }: { options: unknown }) => {
    line.options = options;
    return {
      async *[Symbol.asyncIterator]() {
        while (true) yield await new Promise((resolve) => (line.next = resolve));
      },
      initializationResult: async () => ({ models: MODELS, commands: [], current_permission_mode: "plan" }),
      getSettings: async () => line.settings,
      setModel: async () => undefined,
      setPermissionMode: async () => undefined,
      getContextUsage: async () => ({ totalTokens: 120_000, rawMaxTokens: 1_000_000, percentage: 30 }),
      interrupt: async () => undefined,
      close: () => undefined,
    };
  },
}));

vi.mock("../../src/main/agents/claude/defaults", () => ({ defaultEfforts: () => new Promise(() => undefined) }));

const events = { item: vi.fn(), info: vi.fn(), taken: vi.fn(), reset: vi.fn(), limits: vi.fn(), ended: vi.fn() };

/** Waits until the agent has read the message. */
async function say(message: object): Promise<void> {
  line.next({ uuid: "u", session_id: "s", ...message } as unknown as SDKMessage);
  await new Promise((resolve) => setImmediate(resolve));
}
const status = () => events.info.mock.calls.map(([{ status }]) => status).findLast(Boolean);

beforeEach(() => vi.clearAllMocks());

const start = (more: Partial<AgentStart> = {}) =>
  claude.start(
    {
      ...{ env: "win", path: "C:\\", profile: null, sessionId: "s", resume: false, options: {} },
      ...{ vars: {}, started: () => undefined },
      ...more,
    },
    events satisfies AgentEvents,
  );

it("tells the context as Claude Code itself counts it, and not of the whole window of the model", async () => {
  start();
  await say({ type: "system", subtype: "init", model: "m", permissionMode: "default" });
  await say({ type: "result", subtype: "success", result: "done" });
  await vi.waitFor(() => expect(events.info).toHaveBeenCalledWith({ contextPercent: 30 }));
});

it("calls a stopped turn stopped, also if the next message comes before its end", async () => {
  const agent = start();
  agent.send({ id: "1", text: "one", images: [] });
  await agent.interrupt();
  agent.send({ id: "2", text: "two", images: [] });
  const failed = { type: "result", subtype: "error_during_execution", errors: ["interrupted"] };
  await say(failed);
  expect(events.item.mock.lastCall).toMatchObject([{ level: "info", text: "Stopped." }]);
  // The next turn was not stopped by anybody.
  await say(failed);
  expect(events.item.mock.lastCall).toMatchObject([{ level: "error", text: "interrupted" }]);
});

it("waits for the user as long as a question is open, whatever else the agent does", async () => {
  const agent = start();
  await say({ type: "system", subtype: "init", model: "m", permissionMode: "default" });
  expect(status()).toBe("working");
  const { canUseTool } = line.options as Required<Pick<Options, "canUseTool">>;
  const ask = (toolUseID: string) =>
    canUseTool("Bash", { command: "ls" }, { toolUseID, signal: new AbortController().signal, requestId: toolUseID });
  const asked = [ask("one"), ask("two")];
  expect(status()).toBe("attention");

  await say({ type: "system", subtype: "status", status: "requesting" });
  expect(status()).toBe("attention");
  await say({ type: "result", subtype: "success" });
  expect(status()).toBe("attention");
  agent.answer("ask:one", { kind: "allow" });
  expect(status()).toBe("attention");
  agent.answer("ask:two", { kind: "deny" });
  // The turn has ended meanwhile.
  expect(status()).toBe("idle");
  expect((await Promise.all(asked)).map((result) => result?.behavior)).toEqual(["allow", "deny"]);
});

it("names the model, the effort and the mode that are in force without a choice", async () => {
  const applied = { model: "claude-opus-5-6", effort: "medium" };
  // Claude Code does not take every mode from the settings of a project.
  line.settings = { applied, effective: { permissions: { defaultMode: "bypassPermissions" } } };
  const agent = start();
  await vi.waitFor(() => expect(events.info).toHaveBeenLastCalledWith({ model: "opus", effort: "medium" }));
  const modes = events.info.mock.calls.flatMap(([{ permissionMode }]) => permissionMode ?? []);
  expect(modes).toEqual(["plan"]);
  line.settings = { applied: { model: "claude-haiku-5-5", effort: null } };
  await agent.configure({ model: "haiku" });
  await vi.waitFor(() => expect(events.info).toHaveBeenLastCalledWith({ model: "haiku", effort: undefined }));
});

it("follows the models of a conversation, whatever the settings have named", async () => {
  const told = () => events.info.mock.calls.flatMap(([{ model }]) => model ?? []).at(-1);
  const turn = async (model: string) => {
    line.settings = { applied: { model, effort: "medium" }, effective: { model: "opusplan" } };
    await say({ type: "result", subtype: "success" });
  };
  line.settings = { applied: { model: "claude-sonnet-5-6" }, effective: { model: "opusplan" } };
  start();
  await vi.waitFor(() => expect(told()).toBe("opusplan"));
  await turn("claude-haiku-5-5");
  expect(told()).toBe("haiku");
  await turn("claude-sonnet-5-6");
  expect(told()).toBe("sonnet");
  // One that the first answer did not list gets a name too.
  await turn("claude-opus-4-8");
  expect(told()).toBe("claude-opus-4-8");
  const { models } = events.info.mock.calls.map(([info]) => info).findLast((info) => info.models);
  expect(models.at(-1)).toMatchObject({ id: "claude-opus-4-8", name: "Opus 4.8" });
});

it("saves nothing if it works with a copy of the conversation", () => {
  start({ resume: true, copy: true });
  expect(line.options).toMatchObject({ resume: "s", forkSession: true, persistSession: false });
  start({ resume: true });
  expect(line.options).not.toHaveProperty("forkSession");
  expect(line.options).not.toHaveProperty("persistSession");
});
