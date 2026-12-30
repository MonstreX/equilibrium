#!/usr/bin/env node
// Stands in for Claude Code in the live tests on Linux: the user's real agent and profiles are never started. It does
// the same as `fake-claude.cs` on Windows, where the app starts only real programs.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

const configured = process.env.CLAUDE_CONFIG_DIR ?? "";
const profile = configured || join(process.env.HOME, ".claude");
const login = join(profile, ".credentials.json");
const record = join(profile, "sessions", `${process.pid}.json`);
const beside = (name) => join(import.meta.dirname, name);

const title = (text) => process.stdout.write(`\u001b]0;${text}\u0007`);
const linesOf = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);

function status() {
  const account = { loggedIn: true, email: `${basename(profile)}@test`, subscriptionType: "pro" };
  console.log(JSON.stringify(existsSync(login) ? account : { loggedIn: false }));
}

/** The first number is the length of the profile's name, so every account shows its own one. */
function usage() {
  if (readFileSync(0, "utf8").trim() !== "/usage" || !existsSync(login)) {
    process.exitCode = 1;
    return;
  }
  const limits = [
    { kind: "session", percent: basename(profile).length, resets_at: "2099-01-01T00:00:00Z" },
    { kind: "weekly_all", percent: 85, resets_at: "2099-01-02T00:00:00Z" },
  ];
  console.log('{"type":"system"}');
  console.log(JSON.stringify({ type: "assistant", usage_report: { rate_limits: { limits } } }));
}

/** When this process has started, in the words of Linux. */
const start = () => readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" ")[19];

function keep(sessionId) {
  mkdirSync(join(profile, "sessions"), { recursive: true });
  const facts = { kind: "interactive", procStart: start(), sessionId, cwd: process.cwd() };
  writeFileSync(record, JSON.stringify(facts));
}

function save(file, sessionId, content) {
  const last = linesOf(file).at(-1);
  const parentUuid = last ? JSON.parse(last).uuid : null;
  const entry = { type: "user", uuid: randomUUID(), parentUuid, sessionId, message: { role: "user", content } };
  appendFileSync(file, `${JSON.stringify({ ...entry, timestamp: new Date().toISOString(), isSidechain: false })}\n`);
}

let statusCommand;
let browser;

/** Every message fills a tenth of the context. Before the first one the agent does not know it. */
function tell(session_id, messages, hasLimits) {
  if (!statusCommand) return;
  const context_window = { used_percentage: messages === 0 ? null : messages * 10 };
  const rate_limits = hasLimits ? { five_hour: { used_percentage: 64, resets_at: 4_070_908_800 } } : undefined;
  const input = `${JSON.stringify({ session_id, context_window, rate_limits })}\n`;
  spawnSync("sh", ["-c", statusCommand], { input, stdio: ["pipe", "inherit", "inherit"] });
}

/** `browse {"name": "read"}` calls a tool of the browser through the server named in the settings. */
function browse(call) {
  const env = { ...process.env, CALL: call };
  spawnSync(process.execPath, [beside("fake-mcp.mjs"), browser], { env, stdio: "inherit" });
}

async function talk(id) {
  const folder = join(profile, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(folder, { recursive: true });
  const fileOf = () => join(folder, `${id}.jsonl`);
  const before = linesOf(fileOf()).length;
  console.log(`profile=[${configured}] messages=${before}`);
  tell(id, before, false);
  title("\u2733 ready");
  keep(id);
  for await (const line of createInterface({ input: process.stdin })) {
    if (line === "quit") break;
    if (line.startsWith("browse ")) {
      title("\u2802 browse");
      browse(line.slice("browse ".length));
      title("\u2733 done");
    } else if (line === "/clear") {
      id = randomUUID();
      keep(id);
      title("\u2733 new");
    } else {
      save(fileOf(), id, line);
      title(`${line === "work" ? "\u2802" : "\u2733"} ${line}`);
      console.log(`got ${line}`);
      tell(id, linesOf(fileOf()).length, line === "limits");
    }
  }
  rmSync(record, { force: true });
  // The terminal it has read from would keep it alive.
  process.exit();
}

const MCP = "--mcp-config=";
let args = process.argv.slice(2);
const config = args.find((one) => one.startsWith(MCP));
if (config) {
  browser = config.slice(MCP.length);
  args = args.filter((one) => one !== config && one !== "--allowedTools=mcp__ade-browser");
}
if (args.length > 1 && args[0] === "--settings") {
  statusCommand = JSON.parse(readFileSync(args[1], "utf8")).statusLine?.command;
  args = args.slice(2);
}
const all = args.join(" ");
if (all === "auth status") status();
else if (all === "--version") console.log("9.8.7 (Claude Code)");
else if (all === "auth login") {
  mkdirSync(profile, { recursive: true });
  if (existsSync(join(profile, "ask"))) {
    console.log("Press Enter to log in");
    spawnSync("sh", ["-c", "read -r _"], { stdio: "inherit" });
  }
  writeFileSync(login, "{}");
  console.log("logged in");
} else if (all.startsWith("-p ")) usage();
else if (all.includes("--input-format")) {
  // In this process: the app ends it together with its streams. The arguments are the same.
  await import(beside("fake-chat.mjs"));
} else if (args.length === 2 && ["--session-id", "--resume"].includes(args[0])) await talk(args[1]);
else if (args.length === 0) await talk(randomUUID());
else console.log(`profile=[${configured}] args=[${all}]`);
