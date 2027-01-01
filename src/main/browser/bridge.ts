import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { distroOf, isHost } from "@shared/env";
import type { EnvId } from "@shared/types";
import { host } from "../env/host";
import { windowsToWsl } from "../env/paths";
import { SERVER_NAME } from "./tools";

export interface BridgePaths {
  /** The app itself; it runs the script as Node does. */
  program: string;
  /** `resources/browser/bridge.cjs` */
  script: string;
  /** The folder with the files of the tabs, see `TabFolders`. */
  run: string;
}

/**
 * Files of a tab: the name of the pipe with the key for the script, the settings for Claude, and the option for
 * Codex. The shells of the tab add them to an agent that is started there, see `resources/shell`.
 */
const KEY = "browser-key";
const FOR_CLAUDE = "browser.json";
const FOR_CODEX = "browser-codex";
const FILES = [KEY, FOR_CLAUDE, FOR_CODEX];

/** Time for the script to say who it is. */
const HELLO_MS = 5000;
const KEY_LENGTH = 48;

export interface Program {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** Signs that mean something in TOML, or between double quotes in cmd or in PowerShell. */
const SPECIAL = /['"`$%^\u2018-\u201f]/;

/** A question about a site waits for a person, and Codex would give up after a minute. */
const PATIENCE_S = 24 * 60 * 60;

/** Text of TOML. Both kinds of quotes are written as in JSON if the text has one of them. */
const quoted = (text: string) => (SPECIAL.test(text) ? JSON.stringify(text) : `'${text}'`);

/** The option that names the program for a Codex that no shell starts. */
export function chatOption({ command, args, env }: Program, server = SERVER_NAME): string {
  const fields = [
    `command=${quoted(command)}`,
    `args=[${args.map(quoted).join(",")}]`,
    `env={${Object.entries(env)
      .map(([name, value]) => `${name}=${quoted(value)}`)
      .join(",")}}`,
    // The app itself asks about the sites, and the chat shows only what is closed off: no other permission is needed.
    "default_tools_approval_mode='approve'",
    `tool_timeout_sec=${PATIENCE_S}`,
  ];
  return `mcp_servers.${server}={${fields.join(",")}}`;
}

/** The same for the shells; `null` if a path has a sign that some of them would not pass on. */
export function codexOption(program: Program): string | null {
  return [program.command, ...program.args].some((text) => SPECIAL.test(text)) ? null : chatOption(program);
}

/** Whose key it is, and for which of the servers with tools. */
interface Holder {
  agentId: string;
  server: string;
}

/**
 * Gives the browser to agents that start a program for it, and to those in chats also other tools. Each of them proves
 * with a key that it runs in a tab.
 */
export class Bridge {
  private readonly pipe = host.channel(`ade-${randomUUID()}`);
  private readonly keys = new Map<string, Holder>();
  private readonly sockets = new Map<Socket, string>();
  private readonly server: Server;

  constructor(
    private readonly paths: BridgePaths,
    private readonly serverFor: (agentId: string, server: string) => McpServer,
  ) {
    this.server = createServer((socket) => this.welcome(socket));
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.pipe, resolve);
    });
  }

  /** Writes the files for the agents of a tab and returns the options for Codex in a chat and in a shell. */
  prepare(agentId: string, env: EnvId): { chat: string; shell: string | null; program: Program } {
    const server = this.programFor({ agentId, server: SERVER_NAME }, env, KEY);
    const folder = this.folderOf(agentId, env);
    const settings = { mcpServers: { [SERVER_NAME]: { type: "stdio", ...server } } };
    writeFileSync(join(folder, FOR_CLAUDE), JSON.stringify(settings, null, 2));
    const shell = codexOption(server);
    if (shell) writeFileSync(join(folder, FOR_CODEX), shell);
    else rmSync(join(folder, FOR_CODEX), { force: true });
    return { chat: chatOption(server), shell, program: server };
  }

  /** Other tools for the agent of a chat; shells know nothing of them. */
  lend(agentId: string, env: EnvId, server: string): { chat: string; program: Program } {
    const program = this.programFor({ agentId, server }, env, `${server}-key`);
    return { chat: chatOption(program, server), program };
  }

  private programFor(holder: Holder, env: EnvId, file: string): Program {
    const { agentId, server } = holder;
    const known = [...this.keys].find(([, one]) => one.agentId === agentId && one.server === server)?.[0];
    const key = known ?? randomBytes(KEY_LENGTH / 2).toString("hex");
    this.keys.set(key, holder);
    const folder = this.folderOf(agentId, env);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, file), `${this.pipe}\n${key}`, { mode: 0o600 });
    const { program, script } = this.paths;
    const inWsl = !isHost(env);
    return {
      command: inWsl ? windowsToWsl(program) : program,
      args: [script, join(folder, file)],
      // A Windows program can be started from WSL and gets the variables named in WSLENV.
      env: { ELECTRON_RUN_AS_NODE: "1", ...(inWsl ? { WSLENV: "ELECTRON_RUN_AS_NODE" } : {}) },
    };
  }

  /** Agents that are started in the tab from now on do without the browser. */
  withdraw(agentId: string, env: EnvId): void {
    for (const name of FILES) rmSync(join(this.folderOf(agentId, env), name), { force: true });
  }

  /** The tab of the agent is closed. */
  forget(agentId: string): void {
    for (const [key, holder] of this.keys) if (holder.agentId === agentId) this.keys.delete(key);
    for (const [socket, id] of this.sockets) if (id === agentId) socket.destroy();
  }

  stop(): void {
    this.server.close();
    for (const socket of this.sockets.keys()) socket.destroy();
  }

  /** The same folder that the shells of the tab get in `ADE_RUN_DIR`. */
  private folderOf(agentId: string, env: EnvId): string {
    return join(this.paths.run, agentId, distroOf(env) ?? env);
  }

  /** The first line is the key, the rest belongs to the protocol of the agent. */
  private welcome(socket: Socket): void {
    const timer = setTimeout(() => socket.destroy(), HELLO_MS);
    let hello = Buffer.alloc(0);
    const listen = (chunk: Buffer) => {
      hello = Buffer.concat([hello, chunk]);
      const end = hello.indexOf("\n");
      if (end < 0 && hello.length <= KEY_LENGTH) return;
      clearTimeout(timer);
      socket.off("data", listen);
      const holder = this.keys.get(hello.subarray(0, Math.max(0, end)).toString());
      if (holder === undefined) {
        socket.destroy();
        return;
      }
      socket.pause();
      socket.unshift(hello.subarray(end + 1));
      this.serve(socket, holder);
    };
    // A closed terminal breaks the connection; there is nobody to tell.
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      clearTimeout(timer);
      this.sockets.delete(socket);
    });
    socket.on("data", listen);
  }

  private serve(socket: Socket, { agentId, server: name }: Holder): void {
    this.sockets.set(socket, agentId);
    const server = this.serverFor(agentId, name);
    socket.once("close", () => void server.close());
    server.connect(new StdioServerTransport(socket, socket)).then(
      () => socket.resume(),
      () => socket.destroy(),
    );
  }
}
