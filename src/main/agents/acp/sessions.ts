import { isHost } from "@shared/env";
import { t } from "@shared/texts";
import type { ChatItem, EnvId } from "@shared/types";
import type { KeptSession, Search, SessionKeeper } from "../../chat/agent";
import { withoutHistory } from "../../chat/earlier";
import type { Loaded } from "../../chat/past";
import { NotInstalled } from "../../env/find";
import { AcpReader, type AcpUpdate } from "./reader";
import { type AcpProgram, type AcpServer, askAcp } from "./server";

/** An agent that repeats a page would never come to the end. */
const MAX_PAGES = 200;
const LOAD_MS = 120_000;

interface Listed {
  sessionId: string;
  cwd: string;
  title?: string | null;
  updatedAt?: string | null;
}

interface Page {
  sessions: Listed[];
  nextCursor?: string | null;
}

/** In WSL only the shell knows whether the program is there. */
const isAway = (env: EnvId, error: Error) =>
  error instanceof NotInstalled || (!isHost(env) && /command not found|No such file/i.test(error.message));

/** Each stands at the beginning or after a colon: before "session" may be what is really missing. */
const MISSING = [
  /(^|: )(the )?(session|conversation|thread) ((with )?(id )?session )?((is|was|could|does) )?not (be )?(found|exist)/i,
  /(^|: )(no such|unknown) (session|conversation|thread)\b/i,
  /(^|: )invalid (session|conversation|thread) (id|identifier)\b/i,
  /(^|: )(resource )?not found:? session$/i,
];

/**
 * The agent has answered, but it does not know the conversation. The protocol has no sign for it, so the words decide.
 * They have to be about the conversation: one whose model is missing is still there.
 */
export function isMissing(env: EnvId, error: Error, sessionId: string): boolean {
  if (isAway(env, error)) return false;
  const words = error.message.replaceAll(sessionId, "session").replace(/["'`]/g, "").trim();
  return MISSING.some((one) => one.test(words));
}

type Whose = Pick<KeptSession, "env" | "provider">;

function toKept(whose: Whose, { sessionId, cwd, title, updatedAt }: Listed): KeptSession {
  const at = Date.parse(updatedAt ?? "");
  return {
    ...{ ...whose, sessionId, folder: cwd, isArchived: false },
    ...{ title: withoutHistory(title ?? "") || t().agents.untitled, updatedAt: Number.isNaN(at) ? 0 : at },
  };
}

/** Calls `found` for every page of the list. */
async function readPages(server: AcpServer, cwd: string | undefined, found: (page: Listed[]) => boolean) {
  let cursor: string | null | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const about = { ...(cwd ? { cwd } : {}), ...(cursor ? { cursor } : {}) };
    const { sessions, nextCursor } = await server.request<Page>("session/list", about);
    if (!found(sessions) || !nextCursor || nextCursor === cursor) return;
    cursor = nextCursor;
  }
}

async function list(program: AcpProgram, env: EnvId, path?: string, search?: Search): Promise<KeptSession[]> {
  const kept: KeptSession[] = [];
  const isOver = () => search?.signal.aborted === true;
  const add = (page: Listed[]) => {
    kept.push(...page.map((one) => toKept({ env, provider: program.id }, one)));
    return !isOver();
  };
  try {
    await askAcp({ program, env, signal: search?.signal }, async (server) => {
      if (server.can.list) await readPages(server, path, add);
    });
  } catch (error) {
    // Who does not have the agent has no conversations with it. A search the user has ended returns what it has.
    if (!isOver() && !isAway(env, error as Error)) throw error;
  }
  return kept;
}

/** The agent tells a saved conversation again when it is opened; nothing is written into it. */
export async function loadAcp(
  program: AcpProgram,
  env: EnvId,
  path: string,
  sessionId: string,
): Promise<Loaded | null> {
  const reader = new AcpReader();
  const items = new Map<string, ChatItem>();
  let problem: string | undefined;
  let isOver = false;
  const keep = (told: ChatItem[]) => {
    for (const item of told) items.set(item.id, item);
  };
  const isThere = await askAcp(
    { program, env, workMs: LOAD_MS },
    async (server) => {
      if (!server.can.load) {
        // The chat says itself if the agent cannot go on with it either.
        if (server.can.resume) problem = t().agents.cannotShow(program.name);
        else isOver = true;
        return true;
      }
      await server.request("session/load", { sessionId, cwd: path, mcpServers: [] }, LOAD_MS);
      return true;
    },
    {
      notified: (method, params) =>
        method === "session/update" && params.update && keep(reader.read(params.update as AcpUpdate)),
    },
  ).catch((error: Error) => {
    if (isMissing(env, error, sessionId)) return false;
    throw error;
  });
  keep(reader.finish());
  return isThere ? { items: [...items.values()], problem, ...(isOver ? { isOver } : {}) } : null;
}

export function acpSessions(program: AcpProgram): SessionKeeper {
  const cannot = () => Promise.reject(new Error(t().agents.cannotDo(program.name)));
  return {
    list: (env, path, search) => list(program, env, path, search),
    rename: cannot,
    archive: cannot,
    remove: (env, sessionId) =>
      askAcp({ program, env }, async (server) => {
        if (!server.can.remove) return cannot();
        await server.request("session/delete", { sessionId });
      }).catch((error: Error) => {
        throw isMissing(env, error, sessionId) ? new Error(t().conversation.gone) : error;
      }),
  };
}
