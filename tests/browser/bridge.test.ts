import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bridge, codexOption } from "../../src/main/browser/bridge";
import { place } from "./stage";

const SCRIPT = resolve(import.meta.dirname, "../../resources/browser/bridge.cjs");
const here = place();
let bridge: Bridge;
const programs: ChildProcess[] = [];
const serverFor = vi.fn((agentId: string, _server: string) => {
  const server = new McpServer({ name: "test", version: "1" });
  server.registerTool("who", { description: "" }, () => ({ content: [{ type: "text", text: `agent ${agentId}` }] }));
  return server;
});
const file = (name: string, env = "win") => join(here.root, "run", "agent", env, name);

beforeEach(async () => {
  serverFor.mockClear();
  bridge = new Bridge({ program: process.execPath, script: SCRIPT, run: join(here.root, "run") }, serverFor);
  await bridge.start();
});
afterEach(() => {
  bridge.stop();
  for (const program of programs.splice(0)) program.kill();
});

/** Starts the program as an agent does, from its settings. */
function start() {
  const { mcpServers } = JSON.parse(readFileSync(file("browser.json"), "utf8"));
  const { command, args, env } = mcpServers["ade-browser"];
  const program = spawn(command, args, { env: { ...process.env, ...env }, windowsHide: true });
  programs.push(program);
  let said = "";
  for (const stream of [program.stdout, program.stderr])
    stream.setEncoding("utf8").on("data", (text) => (said += text));
  const ended = new Promise<number | null>((done) => program.on("close", done));
  const send = (message: object) => program.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  return { program, send, ended, said: () => said, args };
}

const HELLO = {
  ...{ id: 1, method: "initialize" },
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
};

it("joins the program of an agent with the tools of its tab", async () => {
  bridge.prepare("agent", "win");
  const { program, send, said, ended, args } = start();
  // The list of processes is open to every program, so the key is not in it.
  expect(args).toEqual([SCRIPT, file("browser-key")]);
  // Before the first answer: nothing may get lost behind the key.
  send(HELLO);
  send({ method: "notifications/initialized" });
  send({ id: 2, method: "tools/call", params: { name: "who", arguments: {} } });
  await vi.waitFor(() => expect(said()).toContain("agent agent"), 5000);
  program.stdin.end();
  expect(await ended).toBe(0);
});

it("lets nobody in without the key, and nobody after the tab is closed", async () => {
  bridge.prepare("agent", "win");
  const [pipe] = readFileSync(file("browser-key"), "utf8").split("\n");
  for (const text of ["f".repeat(48), "", "x".repeat(200)]) {
    await new Promise<void>((done) => {
      const socket = connect(pipe, () => socket.write(`${text}\n${JSON.stringify(HELLO)}\n`));
      socket.on("error", () => undefined).on("close", () => done());
    });
  }
  expect(serverFor).not.toHaveBeenCalled();
  const open = start();
  open.send(HELLO);
  await vi.waitFor(() => expect(open.said()).toContain("serverInfo"), 5000);
  bridge.forget("agent");
  expect(await open.ended).toBe(0);
  const late = start();
  late.program.stdin.on("error", () => undefined);
  late.send(HELLO);
  await late.ended;
  expect(serverFor).toHaveBeenCalledTimes(1);
});

it("lends the same way to other tools, each with a key of its own", async () => {
  bridge.prepare("agent", "win");
  const { chat, program } = bridge.lend("agent", "win", "ade-chat");
  expect(chat).toContain("mcp_servers.ade-chat={");
  expect(program.args[1]).toBe(file("ade-chat-key"));
  expect(readFileSync(file("ade-chat-key"), "utf8")).not.toBe(readFileSync(file("browser-key"), "utf8"));
  const [pipe, key] = readFileSync(file("ade-chat-key"), "utf8").split("\n");
  const socket = connect(pipe, () => socket.write(`${key}\n${JSON.stringify({ jsonrpc: "2.0", ...HELLO })}\n`));
  await new Promise((done) => socket.once("data", done));
  expect(serverFor).toHaveBeenCalledWith("agent", "ade-chat");
  socket.destroy();
  // The shells of a terminal hear only of the browser.
  expect(readFileSync(file("browser.json"), "utf8")).not.toContain("ade-chat");
});

it("keeps the key of a tab, so that a running agent can come back", () => {
  bridge.prepare("agent", "win");
  const before = readFileSync(file("browser-key"), "utf8");
  bridge.prepare("agent", "win");
  expect(readFileSync(file("browser-key"), "utf8")).toBe(before);
});

it("names the program of Windows for an agent in WSL", () => {
  const linux = new Bridge(
    { program: "C:\\a b\\ADE.exe", script: "C:\\b.cjs", run: join(here.root, "run") },
    serverFor,
  );
  linux.prepare("agent", "wsl:Ubuntu");
  expect(JSON.parse(readFileSync(file("browser.json", "Ubuntu"), "utf8")).mcpServers["ade-browser"]).toMatchObject({
    ...{ command: "/mnt/c/a b/ADE.exe", args: ["C:\\b.cjs", file("browser-key", "Ubuntu")] },
    env: { ELECTRON_RUN_AS_NODE: "1", WSLENV: "ELECTRON_RUN_AS_NODE" },
  });
});

it("takes the files away when the user does not want the browser for agents", () => {
  bridge.prepare("agent", "win");
  writeFileSync(file("claude"), "profile");
  bridge.withdraw("agent", "win");
  const left = ["browser-key", "browser.json", "browser-codex", "claude"].filter((name) => existsSync(file(name)));
  expect(left).toEqual(["claude"]);
});

describe("codexOption", () => {
  const program = (command: string) => ({ command, args: ["C:\\b.cjs", "C:\\k"], env: { A: "1" } });

  it("is one value of TOML", () => {
    expect(codexOption(program("C:\\Program Files (x86)\\ADE & co\\ADE.exe"))).toBe(
      "mcp_servers.ade-browser={command='C:\\Program Files (x86)\\ADE & co\\ADE.exe',args=['C:\\b.cjs','C:\\k']," +
        "env={A='1'},default_tools_approval_mode='approve',tool_timeout_sec=86400}",
    );
  });

  it.each(["C:\\it's\\a.exe", "C:\\$x\\a.exe", "C:\\%x%\\a.exe", "C:\\`x\\a.exe", "C:\\“x”\\a.exe"])(
    "leaves out a path that a shell would change: %s",
    (path) => {
      expect(codexOption(program(path))).toBeNull();
    },
  );
});
