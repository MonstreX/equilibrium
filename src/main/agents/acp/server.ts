import type { ProviderId } from "@shared/agents";
import { APP_NAME } from "@shared/name";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import type { Vars } from "../../env/exec";
import { host, type ProgramStart } from "../../env/host";
import { type AgentProcess, spawnIn } from "../../env/run";
import { ANSWER_MS, JsonRpc, type Params, type RpcEvents } from "../rpc";

/** The first start of a program after its update may take a while. */
const START_MS = 60_000;
/** So long an agent may put its things in order at the end. */
const LEAVES_MS = 3000;

/** A program that speaks the Agent Client Protocol. */
export interface AcpProgram {
  id: ProviderId;
  name: string;
  /** Fails if it is not installed. */
  command(env: EnvId): ProgramStart;
}

export interface AcpStart {
  program: AcpProgram;
  env: EnvId;
  cwd?: string;
  vars?: Vars;
  signal?: AbortSignal;
  /** So long the questions of `askAcp` may take, without the start. */
  workMs?: number;
}

/** What the agent has told that it can do. Everything the app does not know is left out. */
export interface AcpAbilities {
  /** Tells the whole conversation again. */
  load: boolean;
  /** Goes on without telling it again. */
  resume: boolean;
  list: boolean;
  remove: boolean;
  images: boolean;
}

interface Told {
  protocolVersion?: number;
  agentInfo?: { version?: string } | null;
  agentCapabilities?: {
    loadSession?: boolean;
    promptCapabilities?: { image?: boolean };
    sessionCapabilities?: { list?: object | null; resume?: object | null; delete?: object | null };
  };
}

/** The version of the protocol this app speaks. */
const PROTOCOL = 1;

/** A running agent of this protocol. */
export class AcpServer {
  readonly can: AcpAbilities = { load: false, resume: false, list: false, remove: false, images: false };
  version: string | undefined;
  private readonly rpc: JsonRpc;

  private constructor({ program, env, cwd, vars, signal }: AcpStart, events: RpcEvents) {
    const { name } = program;
    this.rpc = new JsonRpc(
      spawnIn({ env, ...program.command(env), cwd, vars }),
      events,
      {
        ended: () => t().agents.ended(name),
        silent: (method) => t().agents.silent(name, method),
        failed: () => t().agents.failed(name),
      },
      { jsonrpc: "2.0" },
    );
    // Not by `spawn`: it would end only cmd in front of the agent.
    signal?.addEventListener("abort", () => host.endTree(this.process), { once: true });
  }

  get process(): AgentProcess {
    return this.rpc.process;
  }

  /** Starts the agent; `started` gets it at once, the promise is kept when it is ready for requests. */
  static async start(
    start: AcpStart,
    events: RpcEvents = {},
    started?: (server: AcpServer) => void,
  ): Promise<AcpServer> {
    const server = new AcpServer(start, events);
    started?.(server);
    const told = await server.request<Told>(
      "initialize",
      {
        protocolVersion: PROTOCOL,
        // It reads files and runs commands itself.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: APP_NAME.toLowerCase(), title: APP_NAME, version: "0.1.0" },
      },
      START_MS,
    );
    const {
      protocolVersion,
      agentInfo,
      agentCapabilities: { loadSession, promptCapabilities, sessionCapabilities } = {},
    } = told;
    if (protocolVersion !== PROTOCOL) throw new Error(t().agents.otherProtocol(start.program.name));
    server.version = agentInfo?.version;
    Object.assign(server.can, {
      load: loadSession === true,
      resume: !!sessionCapabilities?.resume,
      list: !!sessionCapabilities?.list,
      remove: !!sessionCapabilities?.delete,
      images: promptCapabilities?.image === true,
    });
    return server;
  }

  request<T>(method: string, params: Params, patience?: number | null): Promise<T> {
    return this.rpc.request<T>(method, params, patience);
  }

  notify(method: string, params: Params): void {
    this.rpc.notify(method, params);
  }

  /** Asks the agent to end; one that does not is ended. */
  close(): void {
    this.rpc.close();
    const { process } = this;
    const timer = setTimeout(() => host.endTree(process), LEAVES_MS);
    timer.unref();
    process.once("close", () => clearTimeout(timer));
  }
}

/** Starts the agent for a few questions and ends it afterwards. */
export async function askAcp<T>(
  start: AcpStart,
  work: (server: AcpServer) => Promise<T>,
  events?: RpcEvents,
): Promise<T> {
  const signal = AbortSignal.any([
    AbortSignal.timeout(START_MS + (start.workMs ?? ANSWER_MS)),
    ...(start.signal ? [start.signal] : []),
  ]);
  signal.throwIfAborted();
  let server: AcpServer | undefined;
  try {
    return await work(
      await AcpServer.start({ ...start, signal }, events, (started) => {
        server = started;
      }),
    );
  } finally {
    server?.close();
  }
}
