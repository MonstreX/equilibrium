// The part of the stand-in for Claude Code that a chat talks to: the stream-json protocol of the Agent SDK.
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const option = (name) =>
  args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ?? args[args.indexOf(name) + 1];
const profile =
  process.env.CLAUDE_CONFIG_DIR ||
  join(process.platform === "win32" ? process.env.USERPROFILE : process.env.HOME, ".claude");
const resumed = args.some((arg) => arg.startsWith("--resume"));
const hasMode = args.some((arg) => arg.startsWith("--permission-mode"));
let permissionMode = hasMode ? option("--permission-mode") : "default";
const started = (name) => (args.some((arg) => arg.startsWith(name)) ? option(name) : undefined);
let model = started("--model") ?? "default";
let effort = started("--effort") ?? "medium";
const wireModel = () => (model === "default" ? "claude-fake-7-1" : model);
const session = option(resumed ? "--resume" : "--session-id");
const folder = join(profile, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
const file = join(folder, `${session}.jsonl`);

const print = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const tell = (message) => print({ uuid: randomUUID(), session_id: session, parent_tool_use_id: null, ...message });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const saved = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
let last = saved.map((line) => JSON.parse(line).uuid).findLast(Boolean) ?? null;
// The real one also writes into a conversation that is only opened, unless it is told to save nothing.
if (saved.length > 0 && !args.includes("--no-session-persistence"))
  appendFileSync(file, `${JSON.stringify({ type: "mode", mode: "normal", sessionId: session })}\n`);
function save(type, message, uuid = randomUUID()) {
  mkdirSync(folder, { recursive: true });
  const entry = { type, uuid, parentUuid: last, sessionId: session, message, timestamp: new Date().toISOString() };
  appendFileSync(file, `${JSON.stringify({ ...entry, cwd: process.cwd(), isSidechain: false })}\n`);
  last = uuid;
}

const waiting = new Map();
function ask(tool_name, input, tool_use_id, permission_suggestions) {
  const request_id = randomUUID();
  const request = { subtype: "can_use_tool", tool_name, input, tool_use_id, permission_suggestions };
  print({ type: "control_request", request_id, request });
  return new Promise((done) => waiting.set(request_id, done));
}

async function say(text) {
  const id = randomUUID();
  const part = (event) => tell({ type: "stream_event", event });
  part({ type: "message_start", message: { id } });
  part({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  for (const piece of text.match(/[\s\S]{1,12}/g) ?? []) {
    part({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: piece } });
    await wait(5);
  }
  const message = { id, role: "assistant", content: [{ type: "text", text }] };
  tell({ type: "assistant", message });
  save("assistant", message);
}

async function useTool(name, input, suggestions, act) {
  const id = `toolu_${randomUUID()}`;
  const call = { id: randomUUID(), role: "assistant", content: [{ type: "tool_use", id, name, input }] };
  tell({ type: "assistant", message: call });
  save("assistant", call);
  const answer = await ask(name, input, id, suggestions);
  const allowed = answer.behavior === "allow";
  const content = allowed ? await act(answer) : answer.message;
  const result = { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error: !allowed }] };
  tell({ type: "user", message: result });
  save("user", result);
  return content;
}

function think(thinking) {
  const message = { id: randomUUID(), role: "assistant", content: [{ type: "thinking", thinking, signature: "" }] };
  tell({ type: "assistant", message });
  save("assistant", message);
}

/** An action nobody is asked about. */
async function act(name, input, content, is_error = false) {
  const id = `toolu_${randomUUID()}`;
  const call = { id: randomUUID(), role: "assistant", content: [{ type: "tool_use", id, name, input }] };
  tell({ type: "assistant", message: call });
  save("assistant", call);
  await wait(250);
  const result = { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error }] };
  tell({ type: "user", message: result });
  save("user", result);
}

// The servers inside the app are reached through the same stream.
const connected = new Map();
async function callServer(method, params, server_name = "ade-browser") {
  const request_id = randomUUID();
  const message = { jsonrpc: "2.0", id: request_id, method, params };
  const request = { subtype: "mcp_message", server_name, message };
  print({ type: "control_request", request_id, request });
  const { mcp_response } = await new Promise((done) => waiting.set(request_id, done));
  return mcp_response.result ?? { content: [{ type: "text", text: mcp_response.error.message }] };
}

function connect(server) {
  const clientInfo = { name: "fake", version: "1" };
  const hello = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo };
  if (!connected.has(server)) connected.set(server, callServer("initialize", hello, server));
  return connected.get(server);
}

const PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const background = new Map();
function endWork(task_id, status) {
  background.delete(task_id);
  tell({ type: "system", subtype: "task_notification", task_id, status, output_file: "", summary: "" });
  tell({ type: "system", subtype: "background_tasks_changed", tasks: [...background.values()] });
}

let interrupted = false;
const actions = {
  many: async () => {
    const file_path = join(process.cwd(), "main.rs");
    await say("First I look.");
    await act("Bash", { command: "echo 'one' && ls -la" }, "one");
    await act("Read", { file_path }, "    41→fn main() {\n    42→    let old = 1;\n    43→}");
    think("The value is old.");
    const change = { old_string: "    let old = 1;", new_string: '    let fresh = "two";' };
    await act("Edit", { file_path, ...change }, "The file has been updated");
    await act("Bash", { command: "cargo test" }, "one test has failed", true);
    await wait(900);
    await say("All is done.");
  },
  // An action that takes a while after it was allowed, and then a plan.
  patient: async () => {
    await useTool("Bash", { command: "make all" }, [], () => wait(1500).then(() => "made"));
    await act("ExitPlanMode", { plan: "# The plan\n\nFirst this." }, "approved");
    await wait(1500);
    await say("It is made.");
  },
  // A subagent and a command that go on after the answer, until they are stopped or `settle` comes.
  background: async () => {
    const begin = (task_id, task_type, description, more) => {
      const of = { task_id, task_type, description, ...more };
      background.set(task_id, of);
      tell({ type: "system", subtype: "task_started", ...of });
    };
    begin("a1", "local_agent", "Look through the logs", { is_backgrounded: true });
    begin("b1", "local_bash", "npm run dev", { is_backgrounded: true });
    begin("w1", "local_bash", "a watcher", { ambient: true });
    tell({ type: "system", subtype: "background_tasks_changed", tasks: [...background.values()] });
    await act("Agent", { description: "Look through the logs" }, "It works in the background");
    const usage = { total_tokens: 12_300, tool_uses: 3, duration_ms: 1000 };
    tell({ type: "system", subtype: "task_progress", task_id: "a1", description: "", usage, last_tool_name: "Read" });
    await say("Both go on.");
  },
  settle: async () => {
    for (const task_id of [...background.keys()]) endWork(task_id, "completed");
    await say("The background is quiet.");
  },
  // Blocks that scroll by themselves.
  long: async () => {
    const lines = Array.from({ length: 200 }, (_, index) => (index === 150 ? "the pebble" : `line ${index}`));
    await act("Bash", { command: "npm test" }, lines.join("\n"));
    await say(`\`\`\`\n${"word ".repeat(300)}marble\n\`\`\``);
  },
  // `tasks` begins a list, `finish` completes it.
  tasks: async () => {
    if (process.env.CLAUDE_CODE_ENABLE_TODO_TOOLS !== "1") return say("no tools for tasks");
    const made = [
      ["Read the code", "Reading the code"],
      ["Write the tests", "Writing the tests"],
      ["Run everything", "Running everything"],
    ];
    for (const [index, [subject, activeForm]] of made.entries()) {
      const input = { subject, description: subject, activeForm };
      await act("TaskCreate", input, `Task #${index + 1} created successfully: ${subject}`);
    }
    await act("TaskUpdate", { taskId: "1", status: "completed" }, "Updated task #1 status");
    await act("TaskUpdate", { taskId: "2", status: "in_progress" }, "Updated task #2 status");
    await say("The first task is done.");
  },
  finish: async () => {
    for (const taskId of ["2", "3"]) {
      await act("TaskUpdate", { taskId, status: "completed" }, `Updated task #${taskId} status`);
    }
    await say("All tasks are done.");
  },
  write: async () => {
    const input = { file_path: join(process.cwd(), "made.txt"), content: "one\ntwo" };
    const suggestions = [{ type: "setMode", mode: "acceptEdits", destination: "session" }];
    await say(
      await useTool("Write", input, suggestions, () => {
        writeFileSync(input.file_path, input.content);
        return "written";
      }),
    );
  },
  ask: async () => {
    const options = [
      { label: "Red", description: "warm" },
      { label: "Blue", description: "cold" },
    ];
    const question = { question: "Which colour?", header: "Colour", multiSelect: false, options };
    await say(
      await useTool("AskUserQuestion", { questions: [question] }, [], ({ updatedInput }) =>
        Object.entries(updatedInput.answers)
          .map(([key, value]) => `"${key}"="${value}"`)
          .join(", "),
      ),
    );
  },
  slow: async () => {
    for (let i = 0; i < 300 && !interrupted; i++) await wait(100);
  },
  pause: async () => {
    await wait(4000);
    await say("The pause is over.");
  },
  account: async () => {
    if (readFileSync(join(profile, ".credentials.json"), "utf8") !== "refused")
      return say(`logged in as ${basename(profile)}`);
    const content = [{ type: "text", text: "Please run /login" }];
    tell({
      type: "assistant",
      error: "authentication_failed",
      message: { id: randomUUID(), role: "assistant", content },
    });
  },
  limit: async () => {
    const window = { utilization: 1, resetsAt: 4_070_908_800 };
    const rate_limit_info = { status: "rejected", resetsAt: window.resetsAt, unifiedWindows: { five_hour: window } };
    tell({ type: "rate_limit_event", rate_limit_info });
  },
  // `browse click {"ref": 5}`
  browse: async (text) => {
    const [, name, input] = text.match(/^browse (\w+) ?(.*)$/s);
    await connect("ade-browser");
    // `browse several [["click", {"ref": 5}], ["read", {}]]`: all of them within one answer.
    const given = JSON.parse(input || "{}");
    const answers = [];
    for (const [tool, its] of name === "several" ? given : [[name, given]]) {
      const { content } = await callServer("tools/call", { name: tool, arguments: its });
      answers.push(content.map((part) => part.text ?? `[${part.type} ${part.data.length}]`).join("\n"));
    }
    const answer = answers.join("\n");
    await say(`\`\`\`\n${answer}\n\`\`\`\n\ndone ${name}`);
  },
  // `answer <text>`: says just that.
  answer: async (text) => {
    await say(text.slice("answer ".length));
    await say("did answer");
  },
  // Looks at a picture.
  shoot: async () => {
    const source = { type: "base64", media_type: "image/png", data: PICTURE };
    await act("Read", { file_path: join(process.cwd(), "shot.png") }, [{ type: "image", source }]);
    await say("did shoot it");
  },
  // `draw <address>`: names a file it has made, and a picture of the web.
  draw: async (text) => {
    writeFileSync(join(process.cwd(), "chart.png"), Buffer.from(PICTURE, "base64"));
    await say(`![The chart](chart.png)\n\n![far away](${text.split(" ")[1]})\n\ndid ${text}`);
  },
  // `show page {"html": "…"}`, `show picture {"path": "…"}`
  show: async (text) => {
    const [, what, input] = text.match(/^show (\w+) (.*)$/s);
    if (!args.join(" ").includes("ade-chat")) return say(`no tools to show\n\ndid show ${what}`);
    await connect("ade-chat");
    const call = { name: `show_${what}`, arguments: JSON.parse(input) };
    const { content, isError } = await callServer("tools/call", call, "ade-chat");
    await act(`mcp__ade-chat__show_${what}`, call.arguments, content, isError);
    await say(`did show ${what}`);
  },
  crash: async () => {
    process.stderr.write("the stand-in has crashed");
    process.exit(3);
  },
};

const queue = [];
let busy = false;
async function work() {
  if (busy) return;
  busy = true;
  while (queue.length > 0) {
    const { uuid, message } = queue.shift();
    interrupted = false;
    const text = message.content.map((block) => block.text ?? `[${block.type}]`).join(" ");
    tell({ type: "system", subtype: "init", model: wireModel(), permissionMode });
    tell({ type: "user", message, uuid, isReplay: true });
    save("user", message, uuid);
    const action = actions[text.split(" ")[0]];
    if (action) await action(text);
    else if (text === "where") await say(`${process.platform} ${process.cwd()} ${profile}`);
    else await say(`profile **${basename(profile)}** got: ${text}\n\n\`\`\`js\nconst answer = 42;\n\`\`\``);
    const failed = { subtype: "error_during_execution", is_error: true, errors: ["interrupted"] };
    tell({ type: "result", ...(interrupted ? failed : { subtype: "success", is_error: false, result: "" }) });
  }
  busy = false;
}

const models = [
  {
    ...{ value: "default", resolvedModel: "claude-fake-7-1", displayName: "Default (recommended)", description: "" },
    supportedEffortLevels: ["low", "medium", "high"],
  },
  { value: "small", displayName: "Small fake", description: "" },
];
const commands = [
  { name: "compact", description: "Free up context", argumentHint: "" },
  { name: "review", description: "Look at the changes", argumentHint: "" },
];
const answers = {
  initialize: () => ({
    models,
    commands,
    agents: [],
    account: { email: "me@test.example" },
    claude_code_version: "9.9.9",
    current_permission_mode: permissionMode,
    output_style: "",
    available_output_styles: [],
  }),
  get_usage: () => ({
    session: {
      ...{ total_cost_usd: 1.25, total_api_duration_ms: 65_000, total_duration_ms: 600_000 },
      ...{ total_lines_added: 12, total_lines_removed: 3 },
      model_usage: {
        "fake-model": {
          ...{ inputTokens: 1500, outputTokens: 700, cacheReadInputTokens: 25_000, cacheCreationInputTokens: 900 },
          costUSD: 1.25,
        },
      },
    },
    subscription_type: "max",
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: 41, resets_at: "2099-01-01T10:00:00Z" },
      seven_day: { utilization: 83, resets_at: "2099-01-05T10:00:00Z" },
      model_scoped: [{ display_name: "Fable", utilization: 97, resets_at: "2099-01-05T10:00:00Z" }],
    },
    behaviors: null,
  }),
  mcp_status: () => ({
    mcpServers: [
      { name: "notes", status: "connected" },
      { name: "mail", status: "needs-auth" },
    ],
  }),
  get_context_usage: () => ({ percentage: 12, categories: [] }),
  get_settings: () => ({
    applied: { model: wireModel(), effort: model === "small" ? null : effort },
  }),
  set_model: (request) => {
    model = request.model ?? "default";
  },
  apply_flag_settings: ({ settings }) => {
    effort = settings.effortLevel ?? effort;
  },
  set_permission_mode: ({ mode }) => {
    permissionMode = mode;
    return { mode };
  },
  side_question: async ({ question, history = [] }) => {
    if (question.startsWith("long") || question.includes("take your time")) await wait(60_000);
    if (question === "refused") throw new Error("Unsupported control request subtype");
    if (question === "limit") return { response: "(API error: 429 the limit)", synthetic: true };
    const [, file] = question.match(/^1\t0\t(.+)$/m) ?? [];
    if (question.startsWith("Write the title and the description of the pull request"))
      return { response: "Search all of the history\n\n- One\n- Two" };
    if (question.startsWith("Write the message of the commit"))
      return { response: `\`\`\`\nAdd ${file}\n\nIt was asked for.\n\`\`\`` };
    const before = history.map(({ question, response }) => `${question} = ${response}`).join("; ");
    return { response: `aside **${question}** after [${before}]` };
  },
  stop_task: ({ task_id }) => endWork(task_id, "stopped"),
  cancel_async_message: ({ message_uuid }) => {
    const index = queue.findIndex(({ uuid }) => uuid === message_uuid);
    if (index >= 0) queue.splice(index, 1);
    return { cancelled: index >= 0 };
  },
  interrupt: () => {
    interrupted = true;
    return { still_queued: [] };
  },
};

createInterface({ input: process.stdin })
  .on("line", (line) => {
    const message = JSON.parse(line);
    if (message.type === "user") {
      queue.push(message);
      void work();
    } else if (message.type === "control_response") {
      waiting.get(message.response.request_id)?.(message.response.response);
    } else if (message.type === "control_request") {
      const { request_id, request } = message;
      const reply = (response) => print({ type: "control_response", response: { request_id, ...response } });
      Promise.resolve(answers[request.subtype]?.(request)).then(
        (response = {}) => reply({ subtype: "success", response }),
        ({ message }) => reply({ subtype: "error", error: message }),
      );
    }
  })
  .on("close", () => process.exit(0));
