// Stands in for an agent that starts the server of the browser: `node fake-mcp.mjs <settings of Claude>`. The variable
// CALL has the name and the arguments of one tool. Prints its answer and how the server has ended.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const { command, args, env } = JSON.parse(readFileSync(process.argv[2], "utf8")).mcpServers["ade-browser"];
const server = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] });
const waiting = new Map();
createInterface({ input: server.stdout }).on("line", (line) => {
  const { id, result, error } = JSON.parse(line);
  waiting.get(id)?.(result ?? { content: [{ type: "text", text: error.message }] });
});
server.on("close", (code) => {
  console.log(`server ended ${code}`);
  process.exit(0);
});

const send = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
let last = 0;
function ask(method, params) {
  const id = ++last;
  send({ id, method, params });
  return new Promise((done) => waiting.set(id, done));
}

await ask("initialize", {
  ...{ protocolVersion: "2025-06-18", capabilities: {} },
  clientInfo: { name: "fake", version: "1" },
});
send({ method: "notifications/initialized" });
const { content } = await ask("tools/call", JSON.parse(process.env.CALL));
console.log(content.map((part) => part.text ?? `[${part.type} ${part.data.length}]`).join("\n"));
server.stdin.end();
