import { APP_NAME } from "@shared/name";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import type { Vars } from "../../env/exec";
import { findFolder, makeFolder } from "../../env/folders";
import { joinEnv } from "../../env/paths";
import { type AgentProcess, homeOf, spawnIn } from "../../env/run";
import { ANSWER_MS, JsonRpc, type Params, type RpcEvents } from "../rpc";
import { codexCommand } from "./program";
import { withHolder } from "./writer";

const PAGE = 100;

/**
 * Makes Codex show in the title of its window what it does, the beginning of the number of its conversation and the
 * filling of its context, see `terminal/output.ts`. The scripts of the shells in `resources/shell` have the same text.
 */
export const CODEX_TITLE = "tui.terminal_title=['activity','thread-id','context-used']";

export interface CodexStart {
  env: EnvId;
  /** Profile folder; `null` is the default one. */
  profile: string | null;
  cwd?: string;
  vars?: Vars;
  signal?: AbortSignal;
  /** Additional settings, as after `-c`. */
  options?: string[];
}

/** The default profile of Codex; its conversations are common for all the others. */
export async function codexMain(env: EnvId): Promise<string> {
  return joinEnv(env, await homeOf(env), ".codex");
}

/** A running `codex app-server`. */
export class CodexServer {
  version: string | undefined;
  private readonly rpc: JsonRpc;
  private readonly env: EnvId;

  private constructor(
    { env, cwd, vars, signal, options = [] }: CodexStart,
    private readonly home: string,
    events: RpcEvents,
  ) {
    this.env = env;
    const args = [...options.flatMap((option) => ["-c", option]), "app-server"];
    // The folder is always named: a test that forgot it would work with the user's own profile.
    const child = spawnIn({ env, command: codexCommand(env), args, cwd, signal, vars: { ...vars, CODEX_HOME: home } });
    this.rpc = new JsonRpc(child, events, {
      ended: () => t().agents.ended("Codex"),
      silent: (method) => t().agents.silent("Codex", method),
      failed: () => t().agents.failed("Codex"),
    });
  }

  get process(): AgentProcess {
    return this.rpc.process;
  }

  /** Starts the server; `started` gets it at once, the promise is kept when it is ready for requests. */
  static async start(
    start: CodexStart,
    events: RpcEvents = {},
    started?: (server: CodexServer) => void,
  ): Promise<CodexServer> {
    const home = start.profile ?? (await codexMain(start.env));
    // Codex makes its default folder itself, but refuses a named one that is missing.
    await makeFolder(start.env, home);
    const server = new CodexServer(start, home, events);
    started?.(server);
    const { userAgent } = await server.request<{ userAgent?: string }>("initialize", {
      clientInfo: { name: "ade", title: APP_NAME, version: "0.1.0" },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    // `ade/0.179.0 (Windows …)`: the name of the app with the version of Codex.
    server.version = userAgent?.match(/^[^/]*\/(\S+)/)?.[1];
    server.rpc.notify("initialized");
    return server;
  }

  async request<T>(method: string, params?: Params): Promise<T> {
    try {
      return await this.rpc.request<T>(method, params);
    } catch (error) {
      throw await withHolder(error as Error, this.env, this.home, params?.threadId);
    }
  }

  /** The server ends when nobody can ask it anything more. */
  close(): void {
    this.rpc.close();
  }
}

/** Starts a server for a few questions and ends it afterwards. */
export async function askCodex<T>(start: CodexStart, work: (server: CodexServer) => Promise<T>): Promise<T> {
  const signal = AbortSignal.any([AbortSignal.timeout(ANSWER_MS), ...(start.signal ? [start.signal] : [])]);
  signal.throwIfAborted();
  let server: CodexServer | undefined;
  try {
    return await work(
      await CodexServer.start({ ...start, signal }, {}, (started) => {
        server = started;
      }),
    );
  } finally {
    server?.close();
  }
}

export interface CodexThread {
  id: string;
  preview: string;
  name: string | null;
  cwd: string;
  /** Unix seconds. */
  createdAt: number;
  updatedAt: number;
  source: unknown;
  model?: string | null;
  gitInfo?: { branch?: string | null } | null;
  /** Its file. */
  path?: string | null;
}

/** Codex compares folders letter by letter, and Windows does not care how a drive is written. */
function spellings(path: string): string[] {
  const rest = path.slice(1);
  return /^[a-z]:/i.test(path) ? [path[0].toUpperCase() + rest, path[0].toLowerCase() + rest] : [path];
}

interface ThreadPage {
  data: CodexThread[];
  nextCursor?: string | null;
}

const LISTED = {
  limit: PAGE,
  sortKey: "updated_at",
  // Conversations with every provider of models, but not those of subagents.
  modelProviders: [],
  sourceKinds: ["cli", "vscode", "exec", "appServer"],
};

/** The list of conversations page by page, in the order of their last changes. */
async function* pagesOf(server: CodexServer, wanted: Params = {}): AsyncGenerator<CodexThread[]> {
  let cursor: string | null | undefined;
  do {
    const page: ThreadPage = await server.request("thread/list", { ...LISTED, ...wanted, ...(cursor && { cursor }) });
    yield page.data;
    cursor = page.nextCursor;
  } while (cursor);
}

/** Whether Codex has ever kept a conversation there. It is not started for that. */
export async function hasThreads(env: EnvId): Promise<boolean> {
  const home = await codexMain(env);
  const places = ["sessions", "archived_sessions"].map((name) => findFolder(env, joinEnv(env, home, name)));
  return (await Promise.all(places)).some((found) => found !== "gone");
}

/** All conversations of a folder, or without `path` of all folders. Codex tells those of its archive only by themselves. */
export function listThreads(
  env: EnvId,
  path?: string,
  signal?: AbortSignal,
): Promise<{ active: CodexThread[]; archived: CodexThread[] }> {
  return askCodex({ env, profile: null, signal }, async (server) => {
    const read = async (archived: boolean) => {
      const threads: CodexThread[] = [];
      const wanted = { archived, ...(path !== undefined && { cwd: spellings(path) }) };
      for await (const page of pagesOf(server, wanted)) threads.push(...page);
      return threads;
    };
    return { active: await read(false), archived: await read(true) };
  });
}

/** Codex knows no such conversation; it makes a file for one with the first message. */
export function isMissing(error: unknown): boolean {
  return /not loaded|no rollout|not found/i.test((error as Error).message);
}

/**
 * The conversation whose number begins with `shown`. There is none until its first message has been saved. An old one
 * keeps its place in the list until it gets a new message.
 */
export async function findThread(
  env: EnvId,
  profile: string | null,
  shown: string,
): Promise<{ sessionId: string; cwd: string } | undefined> {
  return askCodex({ env, profile }, async (server) => {
    for await (const page of pagesOf(server)) {
      const thread = page.find(({ id }) => id.startsWith(shown));
      if (thread) return { sessionId: thread.id, cwd: thread.cwd };
    }
    return undefined;
  });
}

/** Whether a conversation can be gone on with. */
export async function hasThread(env: EnvId, profile: string | null, threadId: string): Promise<boolean> {
  return askCodex({ env, profile }, (server) =>
    server.request("thread/read", { threadId, includeTurns: false }).then(
      () => true,
      (error: Error) => {
        if (isMissing(error)) return false;
        throw error;
      },
    ),
  );
}

interface Read<Turn> {
  updatedAt: number;
  turns: Turn[];
  path?: string | null;
}

/** Codex moves the file of a conversation there; no other profile can read it any more. */
export const isInArchive = ({ path }: Pick<CodexThread, "path">): boolean =>
  /[\\/]archived_sessions[\\/]/.test(path ?? "");

/** The conversation as this profile knows it: each keeps an index of its own beside the common files. */
export async function readThread<Turn>(
  env: EnvId,
  profile: string | null,
  threadId: string,
): Promise<Read<Turn> | null> {
  return askCodex({ env, profile }, (server) =>
    server.request<{ thread: Read<Turn> }>("thread/read", { threadId, includeTurns: true }).then(
      ({ thread }) => thread,
      (error: Error) => {
        if (isMissing(error)) return null;
        throw error;
      },
    ),
  );
}

/** That of the profile which has gone on with the conversation last: only this one has all of it. */
export const newestOf = <Turn>(read: Read<Turn>[]): Read<Turn> =>
  read.reduce((best, one) => {
    const later = one.updatedAt - best.updatedAt || one.turns.length - best.turns.length;
    return later > 0 ? one : best;
  });
