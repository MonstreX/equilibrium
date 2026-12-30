// Stands in for an agent that speaks the Agent Client Protocol. It keeps its conversations in the folder `ADE_FAKE_ACP`
// or in the home folder. `--plain`: it can only talk, as a simple agent does. `--modes`: it tells its modes in the older
// way. `--slow`: it takes its time to open a conversation and to change something. `--always`: it asks only for good.
// `--forgetful`: it goes on with a conversation, but cannot tell it. `--login`: it opens nothing and does not end by
// itself. `--refuse`: it changes nothing. `--dies`: it ends instead. `--unusable`: it cannot open what it has. `--odd`: it also sends messages without content.
// `--late`: it takes ten seconds to list its conversations.
// `--sdk`: it puts the reason of an error beside the message, as the library of the protocol does.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const has = (option) => process.argv.includes(option);
const isPlain = has("--plain");
const slowly = (ms) => (has("--slow") ? wait(ms) : undefined);
const folder = process.env.ADE_FAKE_ACP || join(homedir(), "fake-acp");
const PAGE = 2;

const print = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const fileOf = (id) => join(folder, `${id}.json`);
/** Another process of this agent may be writing the file right now: then it is empty or torn for a moment. */
const read = (id) => {
  for (let tries = 0; ; tries++) {
    try {
      return JSON.parse(readFileSync(fileOf(id), "utf8"));
    } catch (error) {
      if (!(error instanceof SyntaxError) || tries === 20) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
};
const save = (one) => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(fileOf(one.sessionId), JSON.stringify(one));
};
const all = () => (existsSync(folder) ? readdirSync(folder).map((name) => read(name.replace(".json", ""))) : []);

const chosen = { model: "fake/small", effort: "low", mode: "build" };
const select = (id, name, category, values) => ({
  ...{ id, name, category, type: "select", currentValue: chosen[id] },
  options: values.map((value) => ({
    value,
    name: value.replace(/^.*\//, "").replace(/^./, (one) => one.toUpperCase()),
  })),
});
const configOptions = () => [
  select("model", "Model", "model", ["fake/small", "fake/large"]),
  select("effort", "Effort", "thought_level", chosen.model === "fake/large" ? ["low", "high", "max"] : ["low", "high"]),
  select("mode", "Mode", "mode", ["build", "plan"]),
];

let session;
let cancelled = false;
const waiting = new Map();
const update = (one, sessionId = session.sessionId) =>
  print({ method: "session/update", params: { sessionId, update: one } });
const say = (sessionUpdate, text, messageId) => update({ sessionUpdate, messageId, content: { type: "text", text } });
const ask = (toolCall, options) => {
  const id = randomUUID();
  print({ id, method: "session/request_permission", params: { sessionId: session.sessionId, toolCall, options } });
  return new Promise((done) => waiting.set(id, done));
};

const OPTIONS = [
  { optionId: "once", name: "Allow once", kind: "allow_once" },
  { optionId: "always", name: "Always allow writing", kind: "allow_always" },
  { optionId: "no", name: "Reject", kind: "reject_once" },
];

async function write(text) {
  const [, name] = text.split(" ");
  const path = join(session.cwd, name);
  const call = { toolCallId: "write-1", title: "write", kind: "edit" };
  update({ sessionUpdate: "tool_call", ...call, status: "pending", rawInput: {} });
  const rawInput = { path, content: "hello" };
  update({ sessionUpdate: "tool_call_update", toolCallId: "write-1", status: "in_progress", rawInput });
  const options = OPTIONS.filter(({ kind }) => !has("--always") || kind !== "allow_once");
  const { outcome } = await ask({ toolCallId: "write-1" }, options);
  if (name === "die.txt") process.exit(3);
  const isAllowed = outcome.outcome === "selected" && outcome.optionId !== "no";
  if (isAllowed) writeFileSync(path, "hello");
  const content = [{ type: "content", content: { type: "text", text: isAllowed ? "written" : "refused" } }];
  update({
    sessionUpdate: "tool_call_update",
    toolCallId: "write-1",
    status: isAllowed ? "completed" : "failed",
    content,
  });
  return isAllowed ? "written" : `not written: ${outcome.optionId ?? outcome.outcome}`;
}

async function answer(text, images) {
  if (text === "fail") throw new Error("The model is not there");
  if (text === "die") process.exit(3);
  if (text.startsWith("write ")) return write(text);
  if (text === "patch") {
    const diff = (name) => ({ type: "diff", path: join(session.cwd, name), oldText: null, newText: name });
    const warning = { type: "content", content: { type: "text", text: "Two files at once" } };
    const content = [warning, ...["one.txt", "two.txt"].map(diff)];
    const { outcome } = await ask({ toolCallId: "patch-1", kind: "edit", title: "2 files", content }, OPTIONS);
    return `patch: ${outcome.optionId}`;
  }
  if (text === "slow") {
    for (let count = 0; count < 600 && !cancelled; count++) await wait(50);
    return "slow";
  }
  if (text === "to plan") {
    chosen.mode = "plan";
    update({ sessionUpdate: "current_mode_update", currentModeId: "plan" });
  }
  if (text === "plan") update({ sessionUpdate: "plan", entries: [{ content: "one step", status: "in_progress" }] });
  say("agent_thought_chunk", "thinking", "m:thought");
  return `echo (${chosen.model}, ${chosen.effort}, ${chosen.mode})${images ? ` images ${images}` : ""}: ${text}`;
}

async function prompt({ prompt: blocks }) {
  cancelled = false;
  const text = blocks.flatMap((block) => block.text ?? []).join("\n");
  const said = await answer(text, blocks.filter(({ type }) => type === "image").length);
  if (cancelled) return { stopReason: "cancelled" };
  for (const piece of said.match(/[\s\S]{1,12}/g)) say("agent_message_chunk", piece, "m:text");
  session.title ||= text;
  session.said.push([text, said]);
  session.updatedAt = new Date().toISOString();
  save(session);
  update({ sessionUpdate: "usage_update", used: 50_000, size: 200_000, cost: { amount: 0.25, currency: "USD" } });
  return { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, cachedReadTokens: 3 } };
}

function open(id) {
  if (!existsSync(fileOf(id))) throw new Error(`Session not found: ${id}`);
  session = read(id);
}

const methods = {
  initialize: () => ({
    // Tests look whether it is gone.
    ...(has("--login") && process.env.ADE_FAKE_PID ? writeFileSync(process.env.ADE_FAKE_PID, String(process.pid)) : {}),
    protocolVersion: 1,
    agentInfo: { name: "Fake", version: "9.9.1" },
    agentCapabilities: isPlain
      ? {}
      : {
          loadSession: !has("--forgetful"),
          promptCapabilities: { image: true },
          sessionCapabilities: { list: {}, resume: {}, delete: {} },
        },
  }),
  "session/new": async ({ cwd, mcpServers }) => {
    if (has("--login")) throw new Error("Authentication required");
    if (has("--odd")) {
      const odd = [
        { method: "session/update", params: null },
        { method: "session/update", params: {} },
      ];
      const question = { id: "odd", method: "session/request_permission", params: null };
      // In one piece with the answer that follows.
      process.stdout.write(`${[...odd, question].map((one) => JSON.stringify(one)).join("\n")}\n`);
    }
    await slowly(300);
    const sessionId = `ses_${randomUUID().slice(0, 8)}`;
    session = { sessionId, cwd, title: "", said: [], updatedAt: new Date().toISOString(), servers: mcpServers.length };
    // As OpenCode does: it is in the list before anything has been said.
    if (!isPlain) save(session);
    setTimeout(() => {
      const availableCommands = [{ name: "compact", description: "Compact the session" }];
      update({ sessionUpdate: "available_commands_update", availableCommands });
    }, 10);
    if (isPlain) return { sessionId };
    const availableModes = ["build", "plan"].map((id) => ({ id, name: id.toUpperCase() }));
    const availableModels = ["fake/small", "fake/large"].map((modelId) => ({ modelId, name: modelId.toUpperCase() }));
    const models = { currentModelId: chosen.model, availableModels };
    if (has("--modes")) return { sessionId, modes: { currentModeId: chosen.mode, availableModes }, models };
    return { sessionId, configOptions: configOptions() };
  },
  "session/resume": ({ sessionId }) => {
    open(sessionId);
    return { configOptions: configOptions() };
  },
  "session/load": ({ sessionId }) => {
    if (has("--unusable")) throw new Error("Model acme/large not found");
    open(sessionId);
    for (const [mine, theirs] of session.said) {
      say("user_message_chunk", mine, `u${session.said.indexOf(mine)}`);
      say("agent_message_chunk", theirs);
    }
    return { configOptions: configOptions() };
  },
  "session/list": async ({ cwd, cursor = "0" }) => {
    if (has("--late")) await wait(10_000);
    const found = all()
      .filter((one) => !cwd || one.cwd === cwd)
      .sort((one, two) => two.updatedAt.localeCompare(one.updatedAt));
    const start = Number(cursor);
    const sessions = found.slice(start, start + PAGE).map(({ said: _said, servers: _servers, ...one }) => one);
    return { sessions, ...(found.length > start + PAGE ? { nextCursor: String(start + PAGE) } : {}) };
  },
  "session/delete": ({ sessionId }) => {
    if (!existsSync(fileOf(sessionId))) throw new Error(`Session not found: ${sessionId}`);
    rmSync(fileOf(sessionId));
    return {};
  },
  "session/set_mode": ({ modeId }) => {
    chosen.mode = modeId;
    return {};
  },
  "session/set_model": ({ modelId }) => {
    chosen.model = modelId;
    return {};
  },
  "session/set_config_option": async ({ configId, value }) => {
    await slowly(300);
    if (has("--dies")) {
      process.stderr.write("it broke");
      process.exit(3);
    }
    if (has("--refuse")) throw new Error(`${value} needs a login`);
    chosen[configId] = value;
    return { configOptions: configOptions() };
  },
  "session/prompt": prompt,
};

createInterface({ input: process.stdin })
  .on("line", async (line) => {
    const { id, method, params, result } = JSON.parse(line);
    if (!method) return waiting.get(id)?.(result);
    if (method === "session/cancel") cancelled = true;
    if (id === undefined) return;
    try {
      print({ id, result: await methods[method](params) });
    } catch (error) {
      const { message } = error;
      const data = { details: message };
      print({ id, error: { code: -32603, ...(has("--sdk") ? { message: "Internal error", data } : { message }) } });
    }
  })
  .on("close", () => (has("--login") ? setInterval(() => undefined, 1000) : process.exit(0)));
