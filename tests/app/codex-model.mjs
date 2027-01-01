// Stands in for the model behind the real Codex. The first word of a message says what the model does:
// `run <command>` asks for a command, `leave <command>` does not wait for its end, `browse <tool> <json>` uses the
// browser of the app, `show <tool> <json>` shows something in the chat, `plan <steps>` tells its steps, `spawn <message>` gives the message to a subagent and ends,
// `slow` answers for a long time, anything else comes back as an echo.
import { createServer } from "node:http";

let number = 0;
const sse = (events) => events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");

const usage = {
  // Codex itself does not count the first 12000 as a part of the context.
  ...{ input_tokens: 20_000, input_tokens_details: null, output_tokens: 10, output_tokens_details: null },
  total_tokens: 20_010,
};
const begun = (id) => ({ type: "response.created", response: { id } });
const done = (id) => ({ type: "response.completed", response: { id, usage } });
const letters = (id, delta) => ({
  ...{ type: "response.output_text.delta", item_id: id, output_index: 0, content_index: 0, delta },
});

const messageOf = (id) => ({ type: "message", role: "assistant", id });
const opening = (id) => ({
  ...{ type: "response.output_item.added", output_index: 0 },
  item: { ...messageOf(id), content: [] },
});

function answer(id, text) {
  return [
    opening(id),
    letters(id, text),
    {
      ...{ type: "response.output_item.done", output_index: 0 },
      item: { ...messageOf(id), content: [{ type: "output_text", text }] },
    },
  ];
}

function command(id, tools, text, more = {}) {
  const name = tools.map((tool) => tool.name ?? "").find((known) => /shell|exec_command/.test(known));
  // Asks for the user's permission, and with it the command runs without the sandbox.
  const escalated = { sandbox_permissions: "require_escalated", justification: "Writes a file" };
  const args = { ...(name === "exec_command" ? { cmd: text } : { command: text }), ...escalated, ...more };
  const call = { id: `fc_${id}`, call_id: `call_${id}`, name, arguments: JSON.stringify(args) };
  const item = { type: "function_call", ...call };
  return [{ type: "response.output_item.done", output_index: 0, item }];
}

/** Tools of other servers come in groups. */
function ofServer(server, id, tools, text) {
  const [, name, args] = text.match(/^(\w+) (.*)$/s);
  const group = tools.find((tool) => server.test(tool.name ?? ""));
  const call = { id: `fc_${id}`, call_id: `call_${id}`, namespace: group?.name, name, arguments: args };
  return [{ type: "response.output_item.done", output_index: 0, item: { type: "function_call", ...call } }];
}

/** `plan done, now, later`: the state of each step by its place. */
function plan(id, text) {
  const steps = text
    .split(", ")
    .map((step, index) => ({ step, status: ["completed", "in_progress"][index] ?? "pending" }));
  const call = {
    id: `fc_${id}`,
    call_id: `call_${id}`,
    name: "update_plan",
    arguments: JSON.stringify({ plan: steps }),
  };
  return [{ type: "response.output_item.done", output_index: 0, item: { type: "function_call", ...call } }];
}

function subagent(id, message) {
  const call = { id: `fc_${id}`, call_id: `call_${id}`, namespace: "multi_agent_v1", name: "spawn_agent" };
  const item = { type: "function_call", ...call, arguments: JSON.stringify({ message }) };
  return [{ type: "response.output_item.done", output_index: 0, item }];
}

function eventsFor(id, { input = [], tools = [] }) {
  // Codex may add a word of its own behind the output.
  const last = input.findLast(({ type, role }) => type?.endsWith("_output") || role === "user");
  if (last?.type?.endsWith("_output")) return answer(id, `the tool said: ${JSON.stringify(last.output)}`);
  const said = last;
  const text = (said?.content ?? []).map((part) => part.text ?? "").join("");
  // Asked for a handoff, it tells what it knows of the conversation.
  if (text.includes("hands this work over")) {
    const known = input.filter(({ role }) => role === "assistant").flatMap(({ content }) => content);
    return answer(id, `known: ${known.map((part) => part.text).join("; ")}`);
  }
  if (text.startsWith("run ")) return command(id, tools, text.slice("run ".length));
  // Codex does not wait for the end of it.
  if (text.startsWith("leave ")) return command(id, tools, text.slice("leave ".length), { yield_time_ms: 300 });
  if (text.startsWith("browse ")) return ofServer(/ade.browser/, id, tools, text.slice("browse ".length));
  if (text.startsWith("show ")) return ofServer(/ade.chat/, id, tools, `show_${text.slice("show ".length)}`);
  if (text.startsWith("plan ")) return plan(id, text.slice("plan ".length));
  if (text.startsWith("spawn ")) return subagent(id, text.slice("spawn ".length));
  return answer(id, `echo: ${text}`);
}

/** A slow answer ends when Codex hangs up. */
async function answerSlowly(response, id) {
  response.write(sse([opening(id)]));
  for (let part = 0; part < 200 && !response.destroyed; part++) {
    response.write(sse([letters(id, `part ${part} `)]));
    await new Promise((next) => setTimeout(next, 200));
  }
  response.end();
}

export function startModel() {
  const server = createServer(async (request, response) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    if (!request.url.endsWith("/responses")) {
      response.writeHead(404).end("{}");
      return;
    }
    const body = JSON.parse(Buffer.concat(parts).toString());
    number++;
    const id = `answer_${number}`;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(sse([begun(id)]));
    const last = body.input?.at(-1);
    if (last?.role === "user" && last.content?.some(({ text }) => text === "slow")) {
      await answerSlowly(response, id);
      return;
    }
    response.end(sse([...eventsFor(id, body), done(id)]));
  });
  return new Promise((ready) => server.listen(0, "127.0.0.1", () => ready(server)));
}

/**
 * Settings of a profile that uses this model and nothing else. The sandbox must never start, since it changes rights of
 * the user's folders: every command of this model asks to run without it.
 */
export function codexConfig(port, folders) {
  const trusted = folders.map((folder) => `[projects.'${folder}']\ntrust_level = "trusted"\n`);
  return `model = "stand-in"
model_provider = "stand-in"
model_context_window = 40000
approval_policy = "on-request"
sandbox_mode = "read-only"
check_for_update_on_startup = false

[analytics]
enabled = false

[model_providers.stand-in]
name = "Stand-in"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0

${trusted.join("\n")}`;
}

// Inside of WSL it is a program of its own, which ends with its input.
if (process.argv[2] === "serve") {
  const server = await startModel();
  console.log(server.address().port);
  process.stdin.resume().on("end", () => process.exit());
}
